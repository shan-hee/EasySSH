package runtime

import (
	"context"
	"slices"
	"strings"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/domain/aichat/provider"
	"github.com/easyssh/shared/aichatui"
	"github.com/easyssh/shared/aipermission"
	"github.com/easyssh/shared/aiprovider"
	"github.com/easyssh/shared/aitools"
	"github.com/easyssh/shared/protocol"
	"github.com/google/uuid"
)

func (m *Manager) runSession(parent context.Context, sessionID, runID string) {
	ctx, cancel := m.newRunContext(parent)
	m.runSessionWithContext(sessionID, ctx, cancel, runID)
}

func (m *Manager) runSessionWithContext(sessionID string, ctx context.Context, cancel context.CancelFunc, runID string) {
	s, ok := m.getSessionByID(sessionID)
	if !ok {
		cancel()
		return
	}

	m.mu.Lock()
	if s.closed || s.currentRunID != runID {
		m.mu.Unlock()
		cancel()
		return
	}
	s.currentRun = cancel
	s.currentRunID = runID
	if s.halted || m.stopping {
		cancel()
	}
	m.mu.Unlock()
	defer cancel()

	scope := access.Current(ctx)
	if !sameConversationActor(scope.Actor(), s.actor) {
		m.failSessionTurn(s, "access_denied", access.ErrForbidden.Error(), runID)
		return
	}
	requirements := []access.Requirement{{Action: protocol.WorkspaceRead}}
	var aiRequirement access.Requirement
	if !scope.IsOwner() {
		ids, err := scope.ServerIDs(ctx)
		if err != nil {
			m.failSessionTurn(s, "access_denied", err.Error(), runID)
			return
		}
		requirements = nil
		for _, id := range ids {
			req := access.Requirement{Action: protocol.AIUse, ServerID: id}
			if scope.Check(ctx, req) == nil {
				requirements = append(requirements, req)
			}
		}
		if len(requirements) == 0 {
			m.failSessionTurn(s, "access_denied", access.ErrForbidden.Error(), runID)
			return
		}
		aiRequirement = requirements[0]
	}
	lease, err := scope.OpenWork(ctx, access.Task, requirements...)
	if err != nil {
		m.failSessionTurn(s, "access_denied", err.Error(), runID)
		return
	}
	defer lease.Close(nil)
	ctx = lease.Context()
	if err := m.refreshRunServerReferences(ctx, s, runID); err != nil {
		m.failSessionTurn(s, "server_reference_unavailable", err.Error(), runID)
		return
	}
	instructions, err := m.runInstructions(ctx, s.id)
	if err != nil {
		m.failSessionTurn(s, "instructions_unavailable", "会话指令不可用："+err.Error(), runID)
		return
	}
	opsContextSummary := m.runOpsContext(ctx, s.scope)

	for turn := 0; ; turn++ {
		if turn >= aiprovider.MaxAutomaticTurns {
			m.failSessionTurn(s, "ai_iteration_limit", "连续自动处理已达到 32 轮，本轮已停止；请检查已完成工作后继续。", runID)
			return
		}
		if ctx.Err() != nil {
			m.markInterrupted(s, runID)
			m.completeTurn(s, false, runID)
			return
		}
		m.mu.RLock()
		historyErr := s.validateHistoryGrowth()
		m.mu.RUnlock()
		if historyErr != nil {
			m.failSessionTurnWithError(s, historyErr, runID)
			return
		}
		config, err := m.resolver.Resolve(ctx)
		if err != nil {
			m.failSessionTurn(s, "config_error", err.Error(), runID)
			return
		}

		m.mu.RLock()
		model := strings.TrimSpace(s.model)
		m.mu.RUnlock()
		if model == "" {
			model = config.Model
		}
		if model == "" || model != config.Model && !slices.Contains(config.Models, model) {
			m.failSessionTurn(s, "model_unavailable", "所选模型不在当前允许的模型列表中", runID)
			return
		}

		tools := m.visibleToolsForSession(s)
		systemPrompt := aitools.SystemPrompt("你是一个服务器管理助手，可以帮助用户管理和操作他们的服务器。", s.permissionMode, provider.SharedToolSpecs(tools), &s.scope) + instructions + opsContextSummary

		m.mu.RLock()
		if s.closed {
			m.mu.RUnlock()
			return
		}
		m.mu.RUnlock()
		charge := func() error {
			if scope.IsOwner() {
				return nil
			}
			return scope.Charge(ctx, aiRequirement, 1)
		}
		if !m.compactIfNeeded(ctx, s, runID, config, model, systemPrompt, charge) {
			return
		}
		m.mu.RLock()
		if s.closed {
			m.mu.RUnlock()
			return
		}
		reasoningEffort := s.reasoningEffort
		contextText := strings.TrimSpace(s.pendingContext)
		reqMessages := s.requestHistory(systemPrompt, s.messages)
		if contextText != "" {
			reqMessages = append(reqMessages, provider.Message{Role: "user", Content: aipermission.ExternalContext(contextText)})
		}
		m.mu.RUnlock()

		assistantMessageID := uuid.NewString()
		m.mu.Lock()
		if s.currentRunID != runID {
			m.mu.Unlock()
			return
		}
		s.streamingMessageID = assistantMessageID
		m.mu.Unlock()
		if err := charge(); err != nil {
			m.failSessionTurn(s, "ai_quota_unavailable", err.Error(), runID)
			return
		}
		result, err := m.factory.StreamTurn(ctx, config, provider.TurnRequest{
			ReasoningEffort: reasoningEffort,
			Model:           model,
			Messages:        reqMessages,
			Tools:           tools,
		}, func(evt provider.Event) error {
			switch evt.Type {
			case provider.EventTextDelta:
				if evt.Delta == "" {
					return nil
				}
				m.appendAssistantDelta(s, assistantMessageID, evt.Delta)
			case provider.EventReasoningDelta:
				if evt.Delta == "" {
					return nil
				}
				m.appendAssistantReasoningDelta(s, assistantMessageID, evt.Delta)
			case provider.EventToolCallStarted, provider.EventToolCallArgumentsDelta, provider.EventToolCallCompleted,
				provider.EventUsageUpdated, provider.EventResponseCompleted:
				eventType := EventProviderCompleted
				switch evt.Type {
				case provider.EventToolCallStarted:
					eventType = EventProviderToolStarted
				case provider.EventToolCallArgumentsDelta:
					eventType = EventProviderToolDelta
				case provider.EventToolCallCompleted:
					eventType = EventProviderToolCompleted
				case provider.EventUsageUpdated:
					eventType = EventProviderUsageUpdated
				}
				evtCopy := evt
				m.emitEvent(s, Event{
					ID: uuid.NewString(), Type: eventType, SessionID: s.id, CreatedAt: time.Now(), Provider: &evtCopy,
				})
				return nil
			default:
				return nil
			}
			m.emitEvent(s, Event{
				ID: uuid.NewString(), Type: EventAssistantDelta, SessionID: s.id, CreatedAt: time.Now(),
				Assistant: &AssistantEventData{MessageID: assistantMessageID, Delta: evt.Delta},
				UIMessage: m.uiMessageForAssistantDelta(s, assistantMessageID),
			})
			return nil
		})
		if err != nil {
			if ctx.Err() != nil {
				m.markInterrupted(s, runID)
				m.completeTurn(s, false, runID)
				return
			}
			m.failSessionTurnWithError(s, err, runID)
			return
		}

		m.mu.Lock()
		s.lastInputTokens = int(result.Usage.InputTokens)
		m.mu.Unlock()
		if !m.finalizeAssistantTurn(s, assistantMessageID, result) {
			m.completeTurn(s, false, runID)
			return
		}
		if len(result.ToolCalls) == 0 {
			m.completeTurn(s, false, runID)
			return
		}

		autoTasks, pendingConfirm := m.materializeTasks(ctx, s, assistantMessageID, result.ToolCalls, runID)
		m.mu.RLock()
		historyErr = s.validateHistoryGrowth()
		m.mu.RUnlock()
		if historyErr != nil {
			m.failSessionTurnWithError(s, historyErr, runID)
			return
		}
		for _, taskID := range autoTasks {
			m.executeTask(ctx, s, taskID)
			if ctx.Err() != nil {
				m.markInterrupted(s, runID)
				m.completeTurn(s, false, runID)
				return
			}
		}

		if ctx.Err() != nil {
			m.markInterrupted(s, runID)
			m.completeTurn(s, false, runID)
			return
		}
		if pendingConfirm {
			m.mu.Lock()
			if s.closed || s.currentRunID != runID {
				m.mu.Unlock()
				return
			}
			confirmations := make([]TaskView, 0)
			for _, id := range s.taskOrder {
				task := s.tasks[id]
				if task != nil && task.view.Status == TaskStatusQueued && task.view.RequiresConfirmation {
					task.view.Status, task.view.UpdatedAt = TaskStatusWaitingConfirm, time.Now()
					confirmations = append(confirmations, task.view)
				}
			}
			s.status = SessionStatusWaitingConfirmation
			s.processing = false
			s.currentRun = nil
			s.currentRunID = ""
			s.updatedAt = time.Now()
			view := m.snapshotSessionLocked(s)
			snapshot := m.snapshotForPersistenceLocked(s)
			m.mu.Unlock()
			if err := m.saveSnapshot(context.Background(), snapshot); err != nil {
				return
			}
			for _, task := range confirmations {
				m.emitTaskEvent(s, EventTaskUpdated, task)
				m.emitEvent(s, Event{ID: uuid.NewString(), Type: EventConfirmationRequested, SessionID: s.id, CreatedAt: time.Now(), Confirmation: &ConfirmationView{TaskID: task.ID, Status: string(task.Status), CreatedAt: time.Now()}, UIMessage: aichatui.TaskMessagePtr(task)})
			}
			m.emitEvent(s, Event{
				ID:        uuid.NewString(),
				Type:      EventSessionCompleted,
				SessionID: s.id,
				CreatedAt: time.Now(),
				Session:   &view,
			})
			return
		}
	}
}
