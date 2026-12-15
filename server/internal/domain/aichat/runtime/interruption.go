package runtime

import (
	"context"
	"strings"
	"time"

	"github.com/easyssh/server/internal/domain/aichat/provider"
	"github.com/easyssh/shared/aichatui"
	"github.com/google/uuid"
)

func (m *Manager) CancelSession(ctx context.Context, sessionID string) error {
	if err := m.beginOperation(); err != nil {
		return err
	}
	defer m.endOperation()
	s, err := m.getOrRestoreSession(ctx, sessionID)
	if err != nil {
		return err
	}

	m.mu.Lock()
	if s.closed {
		m.mu.Unlock()
		return ErrSessionClosed
	}
	cancel := s.currentRun
	toolCancel := s.toolRunCancel
	wasActive := s.processing || s.status == SessionStatusRunning || s.status == SessionStatusWaitingConfirmation
	s.halted = true
	s.pendingContext = ""
	if !s.processing && s.activeToolRuns == 0 {
		s.status = SessionStatusIdle
	}
	now := time.Now()
	s.updatedAt = now
	cancelledTasks := m.cancelActiveTasksLocked(s, now)
	if wasActive {
		s.markRunStopped(now)
	}
	view := m.snapshotSessionLocked(s)
	snapshot := m.snapshotForPersistenceLocked(s)
	m.mu.Unlock()

	if cancel != nil {
		cancel()
	}
	if toolCancel != nil {
		toolCancel()
	}
	if err := m.saveSnapshot(ctx, snapshot); err != nil {
		return err
	}
	for _, task := range cancelledTasks {
		m.emitTaskEvent(s, EventTaskUpdated, task)
	}
	m.emitEvent(s, Event{
		ID:        uuid.NewString(),
		Type:      EventSessionUpdated,
		SessionID: s.id,
		CreatedAt: now,
		Session:   &view,
	})
	return nil
}

func (m *Manager) cancelActiveTasksLocked(s *session, now time.Time) []TaskView {
	cancelled := make([]TaskView, 0)

	answers := toolMessageIndices(s.messages)

	for _, taskID := range s.taskOrder {
		task, ok := s.tasks[taskID]
		if !ok {
			continue
		}
		if task.view.Status != TaskStatusQueued && task.view.Status != TaskStatusWaitingConfirm {
			continue
		}
		task.view.Status = TaskStatusCancelled
		task.view.Result = "操作已取消。"
		task.view.Error = ""
		task.view.UpdatedAt = now
		cancelled = append(cancelled, task.view)

		if _, answered := answers[task.toolCall.ID]; !answered {
			answers[task.toolCall.ID] = len(s.messages)

			s.messages = append(s.messages, provider.Message{Role: "tool", Content: task.view.Result, ToolCallID: task.toolCall.ID})
		}
	}
	return cancelled
}

// Index the first receipt for each call once. Repeatedly scanning the full
// conversation for each interrupted task is quadratic on long histories.
func toolMessageIndices(messages []provider.Message) map[string]int {
	result := make(map[string]int)
	for i := range messages {
		message := &messages[i]
		if message.Role != "tool" {
			continue
		}
		if _, seen := result[message.ToolCallID]; !seen {
			result[message.ToolCallID] = i
		}
	}
	return result
}

// Preserve the interrupted turn both for rendering and the next provider request.
// Caller holds m.mu; clearing streamingMessageID also rejects late stream deltas.
func (s *session) markRunStopped(now time.Time) {
	answered := make(map[string]bool)
	for _, message := range s.messages {
		if message.Role == "tool" {
			answered[message.ToolCallID] = true
		}
	}
	for _, task := range s.tasks {
		if task.view.Status == TaskStatusRunning {
			answered[task.toolCall.ID] = true
		}
	}
	for _, message := range s.messages {
		for _, call := range message.ToolCalls {
			if !answered[call.ID] {
				s.messages = append(s.messages, provider.Message{Role: "tool", ToolCallID: call.ID, Content: "操作已取消。"})
				answered[call.ID] = true
			}
		}
	}
	index := aichatui.LastTurnAssistant(s.messageViews, func(m *MessageView) string { return m.Role })
	if s.streamingMessageID != "" && (index < 0 || s.messageViews[index].ID != s.streamingMessageID) {
		s.messageViews = append(s.messageViews, MessageView{ID: s.streamingMessageID, Role: "assistant", CreatedAt: now})
		index = len(s.messageViews) - 1
	}
	if index < 0 {
		s.messageViews = append(s.messageViews, MessageView{ID: uuid.NewString(), Role: "assistant", CreatedAt: now})
		index = len(s.messageViews) - 1
	}
	external := s.hasExternalContent()
	message := &s.messageViews[index]
	message.ExternalContent = message.ExternalContent || external
	message.StoppedAt = &now
	if s.streamingMessageID != "" && strings.TrimSpace(message.Content) != "" {
		s.messages = append(s.messages, provider.Message{Role: "assistant", Content: message.Content})
	}
	s.streamingMessageID = ""
}

func (m *Manager) markInterrupted(s *session, runID string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if s.closed || s.currentRunID != runID {
		return
	}
	s.halted = true
	m.cancelActiveTasksLocked(s, time.Now())
}
