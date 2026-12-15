package runtime

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/easyssh/server/internal/domain/aichat/provider"
	"github.com/easyssh/server/internal/domain/aichat/registry"
	"github.com/easyssh/shared/aichatui"
	"github.com/easyssh/shared/aipermission"
	"github.com/easyssh/shared/aitools"
	"github.com/easyssh/shared/aiworkspace"
	"github.com/google/uuid"
)

func (m *Manager) executeTask(ctx context.Context, s *session, taskID string) {
	m.mu.Lock()
	task, ok := s.tasks[taskID]
	if !ok || s.closed {
		m.mu.Unlock()
		return
	}
	if ctx.Err() == nil && task.view.Status != TaskStatusCancelled {
		if err := s.validateHistoryGrowth(); err != nil {
			s.halted = true
			// This task has not entered Executor, even if confirmation already
			// marked it running. Other running tasks retain their real outcome.
			task.view.Status = TaskStatusQueued
			cancelled := m.cancelActiveTasksLocked(s, time.Now())
			if s.currentRun != nil {
				s.currentRun()
			}
			if s.toolRunCancel != nil {
				s.toolRunCancel()
			}
			s.updatedAt = time.Now()
			snapshot := m.snapshotForPersistenceLocked(s)
			m.mu.Unlock()
			m.saveSnapshot(context.Background(), snapshot)
			for _, view := range cancelled {
				m.emitTaskEvent(s, EventTaskUpdated, view)
			}
			m.emitEvent(s, Event{ID: uuid.NewString(), Type: EventError, SessionID: s.id, CreatedAt: time.Now(), Error: &ErrorView{Code: "ai_history_limit", Message: err.Error()}})
			return
		}
	}
	if task.view.Status == TaskStatusCancelled || ctx.Err() != nil {
		if task.view.Result == "" {
			task.view.Result = "操作已取消。"
		}
		task.view.Status = TaskStatusCancelled
		task.view.Error = ""
		answered := false
		for _, message := range s.messages {
			if message.Role == "tool" && message.ToolCallID == task.toolCall.ID {
				answered = true
				break
			}
		}
		if !answered {
			s.messages = append(s.messages, provider.Message{Role: "tool", Content: task.view.Result, ToolCallID: task.toolCall.ID})
		}
		task.view.UpdatedAt = time.Now()
		s.updatedAt = task.view.UpdatedAt
		view := task.view
		snapshot := m.snapshotForPersistenceLocked(s)
		m.mu.Unlock()

		m.saveSnapshot(context.Background(), snapshot)
		m.emitTaskEvent(s, EventTaskUpdated, view)
		return
	}
	validation := aitools.ValidateServerReference(&s.scope, task.spec.Parameters, aichatui.LatestServerReferences(s.messageViews), aitools.DecodeArguments(task.toolCall.Arguments))
	if _, visible := aitools.ScopedParameters(&s.scope, task.toolCall.Name, task.spec.Parameters); !visible || !aipermission.SupportsMode(s.permissionMode, task.spec.SupportedModes) {
		validation = "当前权限不允许执行该工具"
	}
	if message := validation; message != "" {
		task.view.Status = TaskStatusFailed
		task.view.Error = message
		task.view.Result = message
		task.view.UpdatedAt = time.Now()
		s.updatedAt = task.view.UpdatedAt
		s.messages = append(s.messages, provider.Message{Role: "tool", Content: message, ToolCallID: task.toolCall.ID})
		view := task.view
		snapshot := m.snapshotForPersistenceLocked(s)
		m.mu.Unlock()

		m.saveSnapshot(context.Background(), snapshot)
		m.emitTaskEvent(s, EventTaskUpdated, view)
		return
	}
	task.toolCall = aitools.ScopeToolCall(&s.scope, task.toolCall, task.spec.Parameters)
	task.view.Arguments = aitools.DecodeArguments(task.toolCall.Arguments)
	task.view.Status = TaskStatusRunning
	task.view.UpdatedAt = time.Now()
	s.updatedAt = task.view.UpdatedAt
	view := task.view
	snapshot := m.snapshotForPersistenceLocked(s)
	m.mu.Unlock()

	if err := m.saveSnapshot(context.Background(), snapshot); err != nil {
		m.mu.Lock()
		task.view.Status = TaskStatusQueued
		m.cancelActiveTasksLocked(s, time.Now())
		s.updatedAt = time.Now()
		m.mu.Unlock()
		return
	}
	if ctx.Err() != nil {
		m.executeTask(ctx, s, taskID)
		return
	}
	m.emitTaskEvent(s, EventTaskUpdated, view)

	executionCtx := aiworkspace.WithFile(ctx, view.Artifact)
	executionCtx = aiworkspace.WithProgress(executionCtx, func(output string) {
		m.mu.Lock()
		active, exists := s.tasks[taskID]
		if !exists || active.view.Status != TaskStatusRunning || ctx.Err() != nil {
			m.mu.Unlock()
			return
		}
		active.view.CommandOutput = output
		active.view.UpdatedAt = time.Now()
		s.updatedAt = active.view.UpdatedAt
		progress := active.view.Public()
		m.mu.Unlock()
		m.emitTaskEvent(s, EventTaskUpdated, progress)
	})
	result, err := task.spec.Executor(executionCtx, task.toolCall.Arguments)

	m.mu.Lock()
	task, ok = s.tasks[taskID]
	if !ok {
		m.mu.Unlock()
		return
	}

	if result.Artifact != nil {
		task.view.Artifact = result.Artifact
		summary := result.Artifact.FileSummary
		task.view.File = &summary
	}
	if result.CommandOutput != "" {
		task.view.CommandOutput = result.CommandOutput
	}
	now := time.Now()
	toolMessage := result.Content
	task.view.Result, task.view.Error = result.Content, ""
	switch {
	case result.Unknown:
		task.view.Status, task.view.Error = TaskStatusUnknown, result.Content
		toolMessage = "工具结果未知，远端可能已发生变化；先只读核对，不能直接重试：" + result.Content
		s.halted = true
		if s.currentRun != nil {
			s.currentRun()
		}
		if s.toolRunCancel != nil {
			s.toolRunCancel()
		}
		m.cancelActiveTasksLocked(s, now)
	case result.Cancelled || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded):
		task.view.Status = TaskStatusCancelled
		if toolMessage == "" {
			toolMessage = "操作未完成，已取消。"
		}
		task.view.Result = toolMessage
	case err != nil:
		task.view.Status, task.view.Error = TaskStatusFailed, err.Error()
		toolMessage = "工具执行失败: " + err.Error()
		task.view.Result = toolMessage
	case result.IsError:
		task.view.Status, task.view.Error = TaskStatusFailed, result.Content
	default:
		task.view.Status = TaskStatusSucceeded
	}

	task.view.UpdatedAt = now
	s.updatedAt = now
	s.messages = append(s.messages, provider.Message{
		Role:       "tool",
		Content:    toolMessage,
		ToolCallID: task.toolCall.ID,
	})
	view = task.view
	snapshot = m.snapshotForPersistenceLocked(s)
	m.mu.Unlock()

	m.saveSnapshot(context.Background(), snapshot)
	m.emitTaskEvent(s, EventTaskUpdated, view)
}

func (m *Manager) materializeTasks(ctx context.Context, s *session, assistantMessageID string, toolCalls []registry.ToolCall, runID string) ([]string, bool) {
	autoTasks := make([]string, 0, len(toolCalls))
	pendingConfirm := false

	for _, tc := range toolCalls {
		if ctx.Err() != nil {
			return nil, false
		}
		spec, ok := m.sessionToolSpec(s, tc.Name)
		tc = aitools.ScopeToolCall(&s.scope, tc, spec.Parameters)
		taskID := uuid.NewString()
		args := aitools.DecodeArguments(tc.Arguments)
		now := time.Now()

		m.mu.RLock()
		requiresConfirmation := requiresUserConfirmation(s.permissionMode, spec)
		m.mu.RUnlock()
		view := TaskView{
			ID:                   taskID,
			AssistantMessageID:   assistantMessageID,
			ToolCallID:           tc.ID,
			ToolName:             tc.Name,
			ToolDisplayName:      coalesce(spec.DisplayName, tc.Name),
			Summary:              aitools.SummarizeTask(tc.Name, args),
			Status:               TaskStatusQueued,
			Dangerous:            spec.Dangerous,
			RequiresConfirmation: requiresConfirmation,
			Arguments:            args,
			CreatedAt:            now,
			UpdatedAt:            now,
		}

		_, visible := aitools.ScopedParameters(&s.scope, tc.Name, spec.Parameters)
		if ok && (!visible || !aipermission.SupportsMode(s.permissionMode, spec.SupportedModes)) {
			ok = false
			view.Error = "当前权限不允许执行该工具"
		}
		m.mu.RLock()
		growthErr := s.validateHistoryGrowth()
		m.mu.RUnlock()
		if growthErr != nil {
			ok = false
			view.Error = growthErr.Error()
		}
		if ok {
			m.mu.RLock()
			validation := aitools.ValidateServerReference(&s.scope, spec.Parameters, aichatui.LatestServerReferences(s.messageViews), args)
			m.mu.RUnlock()
			if validation != "" {
				ok = false
				view.Error = validation
			}
		}
		var origin *ExecutionOrigin
		if trackedExecutionTool(tc.Name) {
			var originErr error
			origin, originErr = m.executionOrigin(ctx, tc)
			if originErr != nil {
				ok = false
				view.Error = originErr.Error()
			}
		}
		if ok && spec.Prepare != nil {
			file, prepareErr := spec.Prepare(ctx, tc.Arguments)
			if prepareErr != nil {
				ok = false
				view.Error = prepareErr.Error()
			} else if file != nil {
				view.Artifact = file
				summary := file.FileSummary
				view.File = &summary
			}
		}

		if !ok {
			view.Status = TaskStatusFailed
			if growthErr != nil {
				view.Status = TaskStatusCancelled
			}
			if view.Error == "" {
				view.Error = fmt.Sprintf("未知工具: %s", tc.Name)
			}
			view.Result = view.Error

			m.mu.Lock()
			if s.currentRunID != runID || s.halted || ctx.Err() != nil {
				m.mu.Unlock()
				return nil, false
			}
			s.tasks[taskID] = &taskState{
				execution: origin,
				spec:      spec,
				toolCall:  tc,
				view:      view,
			}
			s.taskOrder = append(s.taskOrder, taskID)
			s.messages = append(s.messages, provider.Message{
				Role:       "tool",
				Content:    view.Error,
				ToolCallID: tc.ID,
			})
			s.updatedAt = now
			snapshot := m.snapshotForPersistenceLocked(s)
			m.mu.Unlock()

			if err := m.saveSnapshot(context.Background(), snapshot); err != nil {
				return nil, false
			}
			m.emitTaskEvent(s, EventTaskCreated, view)
			m.emitTaskEvent(s, EventTaskUpdated, view)
			continue
		}

		m.mu.Lock()
		if s.currentRunID != runID || s.halted || ctx.Err() != nil {
			m.mu.Unlock()
			return nil, false
		}
		s.tasks[taskID] = &taskState{
			execution: origin,
			spec:      spec,
			toolCall:  tc,
			view:      view,
		}
		s.taskOrder = append(s.taskOrder, taskID)
		s.updatedAt = now
		snapshot := m.snapshotForPersistenceLocked(s)
		m.mu.Unlock()

		if err := m.saveSnapshot(context.Background(), snapshot); err != nil {
			return nil, false
		}
		m.emitTaskEvent(s, EventTaskCreated, view)

		if view.RequiresConfirmation {
			pendingConfirm = true
			continue
		}

		autoTasks = append(autoTasks, taskID)
	}

	return autoTasks, pendingConfirm
}
