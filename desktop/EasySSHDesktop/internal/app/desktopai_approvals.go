package app

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/easyssh/shared/aichatui"
	"github.com/easyssh/shared/aitools"
)

type desktopAIConfirmedToolRun struct {
	ReasoningEffort string
	Context         context.Context
	Cancel          context.CancelFunc
	Request         *desktopAIActiveRequest
	Active          int
	Halted          bool // guarded by sessionMu; wait for every in-flight result before finishing
}

func (s *DesktopAIService) RespondToToolApproval(ctx context.Context, input DesktopAIToolApprovalInput) (DesktopAICreateSessionResponse, error) {
	desktopAISyncMu.RLock()
	defer desktopAISyncMu.RUnlock()
	sessionID := strings.TrimSpace(input.SessionID)
	taskID := strings.TrimSpace(input.ID)
	if sessionID == "" || taskID == "" {
		return DesktopAICreateSessionResponse{}, errors.New("AI session id and task id are required")
	}
	if input.Approved == nil {
		return DesktopAICreateSessionResponse{}, errors.New("AI tool approval decision is required")
	}
	approved := *input.Approved

	s.sessionMu.Lock()
	record, err := s.loadIdleAISession(sessionID)
	if err != nil {
		s.sessionMu.Unlock()
		return DesktopAICreateSessionResponse{}, err
	}

	if record.Status != DesktopAISessionWaitingConfirmation && record.Status != DesktopAISessionRunning {
		s.sessionMu.Unlock()
		return DesktopAICreateSessionResponse{}, errors.New("AI session is not awaiting tool approval")
	}

	taskIndex := desktopAIFindTaskIndex(record.Tasks, taskID)
	if taskIndex < 0 {
		s.sessionMu.Unlock()
		return DesktopAICreateSessionResponse{}, errors.New("AI task not found")
	}
	if record.Tasks[taskIndex].Status != DesktopAITaskWaitingConfirm {
		s.sessionMu.Unlock()
		return DesktopAICreateSessionResponse{}, errors.New("AI task is not awaiting confirmation")
	}
	if approved {
		if err := validateDesktopAIHistoryGrowth(record); err != nil {
			s.sessionMu.Unlock()
			return DesktopAICreateSessionResponse{}, err
		}
		task := record.Tasks[taskIndex]
		spec, ok := desktopAIToolSpecByName(record.PermissionMode, record.Scope, task.ToolName)
		if !ok {
			s.sessionMu.Unlock()
			return DesktopAICreateSessionResponse{}, fmt.Errorf("当前权限不允许执行工具: %s", task.ToolName)
		}
		if message := aitools.ValidateServerReference(desktopAISharedScope(record.Scope), spec.Parameters, aichatui.LatestServerReferences(toAichatUIMessages(record.Messages)), task.Arguments); message != "" {
			s.sessionMu.Unlock()
			return DesktopAICreateSessionResponse{}, errors.New(message)
		}
	}

	now := time.Now().UTC().Format(desktopAITimeLayout)
	run := s.confirmedRuns[sessionID]
	if run != nil && run.Active >= 8 {
		s.sessionMu.Unlock()
		return DesktopAICreateSessionResponse{}, errors.New("AI tool capacity reached")
	}
	if run != nil && (run.Halted || run.Context.Err() != nil) {
		s.sessionMu.Unlock()
		return DesktopAICreateSessionResponse{}, errors.New("AI 本轮已停止，请先核对已有结果")
	}
	if run == nil {
		turnContext, cancelTurn := context.WithCancel(context.Background())
		requestContext, request, beginErr := s.beginAIRequest(turnContext, sessionID)
		if beginErr != nil {
			cancelTurn()
			s.sessionMu.Unlock()
			return DesktopAICreateSessionResponse{}, beginErr
		}
		run = &desktopAIConfirmedToolRun{
			ReasoningEffort: input.ReasoningEffort,
			Context:         requestContext,
			Cancel:          cancelTurn,
			Request:         request,
		}
		if s.confirmedRuns == nil {
			s.confirmedRuns = make(map[string]*desktopAIConfirmedToolRun)
		}
		s.confirmedRuns[sessionID] = run
	}

	taskName := record.Tasks[taskIndex].ToolName
	taskArguments := record.Tasks[taskIndex].Arguments
	if !approved {
		record.Tasks[taskIndex].Status = DesktopAITaskCancelled
		record.Tasks[taskIndex].Result = "用户已拒绝执行该操作。"
		if reason := strings.TrimSpace(input.Reason); reason != "" {
			record.Tasks[taskIndex].Result += " " + reason
		}
		record.Tasks[taskIndex].Error = ""
		record.Tasks[taskIndex].UpdatedAt = now
	} else {
		if spec, ok := desktopAIToolSpecByName(record.PermissionMode, record.Scope, taskName); ok {
			taskArguments = aitools.EnforceScopedArguments(desktopAISharedScope(record.Scope), spec.Parameters, taskArguments)
			record.Tasks[taskIndex].Arguments = taskArguments
		}
		record.Tasks[taskIndex].Status = DesktopAITaskRunning
		record.Tasks[taskIndex].UpdatedAt = now
	}
	run.Active++

	if desktopAIHasPendingConfirmation(record.Tasks) {
		record.Status = DesktopAISessionWaitingConfirmation
	} else {
		record.Status = DesktopAISessionRunning
	}
	record.UpdatedAt = now
	if err := s.saveSession(record); err != nil {
		run.Halted = true
		run.Cancel()
		run.Active--
		if run.Active == 0 {
			delete(s.confirmedRuns, sessionID)
			run.Cancel()
			s.finishAIRequest(sessionID, run.Request)
		}
		s.sessionMu.Unlock()
		return DesktopAICreateSessionResponse{}, err
	}
	view := record.toView()
	s.sessionMu.Unlock()

	s.emitAITaskSnapshot(record, record.Tasks[taskIndex])
	go s.resolveDesktopConfirmedTask(sessionID, taskID, approved, run)

	return DesktopAICreateSessionResponse{
		SessionID:        view.ID,
		Session:          view,
		DefaultTransport: view.DefaultTransport,
	}, nil
}

func (s *DesktopAIService) resolveDesktopConfirmedTask(
	sessionID string,
	taskID string,
	approved bool,
	run *desktopAIConfirmedToolRun,
) {
	desktopAISyncMu.RLock()
	defer desktopAISyncMu.RUnlock()
	result := desktopAIToolResult{Cancelled: true, Content: "操作未开始，已取消。"}
	var executeErr error
	var historyErr error
	if approved && run.Context.Err() == nil {
		record, err := s.loadSession(sessionID)
		if err != nil {
			result.Cancelled = false
			executeErr = err
		} else if index := desktopAIFindTaskIndex(record.Tasks, taskID); index < 0 {
			result.Cancelled = false
			executeErr = errors.New("AI task not found")
		} else if historyErr = validateDesktopAIHistoryGrowth(record); historyErr != nil {
			result.Content = historyErr.Error()
		} else {
			result, executeErr = s.executeWorkspaceTool(run.Context, sessionID, record.Tasks[index])
		}
	}

	s.sessionMu.Lock()
	record, loadErr := s.loadSession(sessionID)
	if loadErr != nil {
		run.Halted = true
		run.Cancel()
		s.finishDesktopConfirmedRunLocked(sessionID, run)
		s.sessionMu.Unlock()
		s.emitAISessionEvent(DesktopAISessionEvent{SessionID: sessionID, Type: "error", Error: "AI 结果无法保存，已停止后续执行：" + loadErr.Error()})
		return
	}
	if s.confirmedRuns[sessionID] != run {
		s.sessionMu.Unlock()
		return
	}

	taskIndex := desktopAIFindTaskIndex(record.Tasks, taskID)
	now := time.Now().UTC().Format(desktopAITimeLayout)
	if taskIndex >= 0 && approved && record.Tasks[taskIndex].Status != DesktopAITaskCancelled {
		record.Tasks[taskIndex].CommandOutput = result.CommandOutput
		if result.Artifact != nil {
			record.Tasks[taskIndex].Artifact = result.Artifact
			summary := result.Artifact.FileSummary
			record.Tasks[taskIndex].File = &summary
		}
		applyDesktopAIToolOutcome(&record.Tasks[taskIndex], result, executeErr)
		if result.Unknown {
			run.Halted = true
			run.Cancel()
		}
		record.Tasks[taskIndex].UpdatedAt = now
	}

	if historyErr != nil {
		run.Halted = true
		run.Cancel()
	}
	if run.Active > 0 {
		run.Active--
	}
	if run.Halted || run.Context.Err() != nil {
		cancelDesktopAIQueuedTasks(&record, now)
	}
	pendingConfirmation := desktopAIHasPendingConfirmation(record.Tasks)
	if run.Active == 0 && (run.Halted || run.Context.Err() != nil) {
		record.Status = DesktopAISessionIdle
	} else if pendingConfirmation {
		record.Status = DesktopAISessionWaitingConfirmation
	} else {
		record.Status = DesktopAISessionRunning
	}
	record.UpdatedAt = now
	saveErr := s.saveSession(record)
	if saveErr != nil {
		run.Halted = true
		run.Cancel()
	}
	shouldContinue := run.Active == 0 && !pendingConfirmation && !run.Halted && run.Context.Err() == nil
	shouldWait := run.Active == 0 && pendingConfirmation
	runFinished := run.Active == 0
	if runFinished {
		delete(s.confirmedRuns, sessionID)
	}
	s.sessionMu.Unlock()

	if saveErr != nil {
		s.emitAISessionEvent(DesktopAISessionEvent{SessionID: sessionID, Type: "error", Error: "AI 执行结果保存失败，已停止后续执行：" + saveErr.Error()})
	} else if taskIndex >= 0 {
		s.emitAITaskSnapshot(record, record.Tasks[taskIndex])
	} else {
		s.emitAISessionSnapshot(record)
	}
	if historyErr != nil {
		s.emitAISessionEvent(DesktopAISessionEvent{SessionID: sessionID, Type: "error", Error: historyErr.Error()})
	}
	if !runFinished {
		return
	}
	if shouldWait || run.Context.Err() != nil {
		run.Cancel()
		s.finishAIRequest(sessionID, run.Request)
		return
	}
	if !shouldContinue {
		return
	}

	defer run.Cancel()
	defer s.finishAIRequest(sessionID, run.Request)
	config, err := s.loadSessionConfig(sessionID)
	if err != nil {
		s.emitAISessionEvent(DesktopAISessionEvent{SessionID: sessionID, Type: "error", Error: err.Error()})
		_, _ = s.failDesktopAITurn(record, err)
		return
	}
	model := strings.TrimSpace(record.Model)
	if model == "" {
		models := config.Models
		if len(models) > 0 {
			model = models[0]
		}
	}
	if !config.Enabled || model == "" || strings.TrimSpace(config.APIKey) == "" {
		err = errors.New("AI model and API key are required")
		s.emitAISessionEvent(DesktopAISessionEvent{SessionID: sessionID, Type: "error", Error: err.Error()})
		_, _ = s.failDesktopAITurn(record, err)
		return
	}
	record.Model = model
	if _, err = s.completeDesktopAITurnWithContext(run.Context, record, config, "", model, run.ReasoningEffort); err != nil {
		s.emitAISessionEvent(DesktopAISessionEvent{SessionID: sessionID, Type: "error", Error: err.Error()})
	}
}

func (s *DesktopAIService) finishDesktopConfirmedRunLocked(sessionID string, run *desktopAIConfirmedToolRun) {
	if run.Active > 0 {
		run.Active--
	}
	if run.Active != 0 {
		return
	}
	delete(s.confirmedRuns, sessionID)
	run.Cancel()
	s.finishAIRequest(sessionID, run.Request)
}

func (s *DesktopAIService) cancelDesktopConfirmedRun(sessionID string) {
	s.sessionMu.Lock()
	run := s.confirmedRuns[sessionID]
	if run != nil {
		run.Halted = true
		run.Cancel()
	}
	s.sessionMu.Unlock()
	if run != nil {
		<-run.Request.Done
	}
}
