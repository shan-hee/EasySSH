package runtime

import (
	"context"
	"strings"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/domain/aichat/provider"
	"github.com/easyssh/shared/aichatui"
	"github.com/google/uuid"
)

func (m *Manager) ConfirmTasks(ctx context.Context, sessionID string, inputs []ConfirmTaskInput) error {
	if err := m.beginOperation(); err != nil {
		return err
	}
	defer m.endOperation()
	s, err := m.getOrRestoreSession(ctx, sessionID)
	if err != nil {
		return err
	}

	if len(inputs) == 0 {
		return ErrInvalidDecision
	}
	for _, input := range inputs {
		if input.Decision != DecisionConfirm && input.Decision != DecisionReject {
			return ErrInvalidDecision
		}
	}

	m.mu.Lock()
	if s.storageErr != nil {
		err := s.storageErr
		m.mu.Unlock()
		return err
	}
	if s.closed {
		m.mu.Unlock()
		return ErrSessionClosed
	}
	if s.currentRunID != "" || s.halted || s.activeToolRuns+len(inputs) > 8 {
		m.mu.Unlock()
		return ErrSessionBusy
	}
	seen := make(map[string]bool, len(inputs))
	historyChecked := false
	for _, input := range inputs {
		if seen[input.TaskID] {
			m.mu.Unlock()
			return ErrInvalidDecision
		}
		seen[input.TaskID] = true
		if input.Decision == DecisionConfirm && !historyChecked {
			if err := s.validateHistoryGrowth(); err != nil {
				m.mu.Unlock()
				return err
			}
			historyChecked = true
		}
		task, ok := s.tasks[input.TaskID]
		if !ok {
			m.mu.Unlock()
			return ErrTaskNotFound
		}
		if task.view.Status != TaskStatusWaitingConfirm {
			m.mu.Unlock()
			return ErrTaskConfirmationNotPending
		}
	}

	now := time.Now()
	resolved := make([]struct {
		view     TaskView
		decision Decision
		status   string
	}, 0, len(inputs))
	if s.toolRunCtx != nil && access.Current(s.toolRunCtx).Actor() != access.Current(ctx).Actor() {
		m.mu.Unlock()
		return access.ErrForbidden
	}
	if err := m.reserveRunsLocked(len(inputs)); err != nil {
		m.mu.Unlock()
		return err
	}
	if s.toolRunCtx == nil {
		s.toolRunCtx, s.toolRunCancel = m.newRunContext(ctx)
		s.toolRunID = uuid.NewString()
	}
	runCtx := s.toolRunCtx
	runID := s.toolRunID
	for _, input := range inputs {
		task := s.tasks[input.TaskID]
		confirmationStatus := string(task.view.Status)
		if input.Decision == DecisionConfirm {
			task.view.Status = TaskStatusRunning
			confirmationStatus = string(TaskStatusRunning)
		} else {
			task.view.Status = TaskStatusCancelled
			task.view.Result = "用户已拒绝执行该操作。"
			confirmationStatus = string(TaskStatusCancelled)
		}
		task.view.UpdatedAt = now
		resolved = append(resolved, struct {
			view     TaskView
			decision Decision
			status   string
		}{
			view:     task.view,
			decision: input.Decision,
			status:   confirmationStatus,
		})
		s.activeToolRuns++
	}
	if s.hasPendingConfirmation() {
		s.status = SessionStatusWaitingConfirmation
	} else {
		s.status = SessionStatusRunning
	}
	s.processing = true
	s.updatedAt = now
	snapshot := m.snapshotForPersistenceLocked(s)
	m.mu.Unlock()

	if err := m.saveSnapshot(ctx, snapshot); err != nil {
		m.mu.Lock()
		for _, input := range inputs {
			task := s.tasks[input.TaskID]
			task.view.Status, task.view.Result = TaskStatusQueued, ""
		}
		m.cancelActiveTasksLocked(s, time.Now())
		s.activeToolRuns -= len(inputs)
		if s.activeToolRuns == 0 {
			s.toolRunCtx, s.toolRunCancel, s.toolRunID = nil, nil, ""
			s.processing, s.status = false, SessionStatusIdle
		}
		s.updatedAt = time.Now()
		m.mu.Unlock()
		for range inputs {
			m.finishRun()
		}
		return err
	}
	for _, item := range resolved {
		view := item.view
		m.emitEvent(s, Event{
			ID:        uuid.NewString(),
			Type:      EventConfirmationResolved,
			SessionID: s.id,
			CreatedAt: now,
			Confirmation: &ConfirmationView{
				TaskID:    view.ID,
				Status:    item.status,
				Decision:  string(item.decision),
				CreatedAt: now,
			},
			UIMessage: aichatui.TaskMessagePtr(view),
		})
	}

	for _, input := range inputs {
		go func(input ConfirmTaskInput) {
			defer m.finishRun()
			m.resolvePendingTask(runCtx, runID, sessionID, input)
		}(input)
	}
	return nil
}

func (m *Manager) resolvePendingTask(ctx context.Context, runID string, sessionID string, input ConfirmTaskInput) {
	s, ok := m.getSessionByID(sessionID)
	if !ok {
		return
	}

	if input.Decision == DecisionConfirm {
		m.executeTask(ctx, s, input.TaskID)
	} else if input.Decision == DecisionReject {
		m.rejectTask(s, input.TaskID, input.Reason)
	}

	m.mu.Lock()
	if s.closed {
		m.mu.Unlock()
		return
	}
	if s.toolRunID != runID {
		m.mu.Unlock()
		return
	}
	if s.activeToolRuns > 0 {
		s.activeToolRuns--
	}
	if s.activeToolRuns > 0 {
		m.mu.Unlock()
		return
	}

	cancel := s.toolRunCancel
	s.toolRunCtx = nil
	s.toolRunCancel = nil
	s.toolRunID = ""
	s.activeToolRuns = 0

	if s.halted || ctx.Err() != nil {
		m.cancelActiveTasksLocked(s, time.Now())
		s.status, s.processing = SessionStatusIdle, false
		s.updatedAt = time.Now()
		view := m.snapshotSessionLocked(s)
		snapshot := m.snapshotForPersistenceLocked(s)
		m.mu.Unlock()
		if cancel != nil {
			cancel()
		}
		m.saveSnapshot(context.Background(), snapshot)
		m.emitEvent(s, Event{ID: uuid.NewString(), Type: EventSessionCompleted, SessionID: s.id, CreatedAt: time.Now(), Session: &view})
		return
	}
	if s.hasPendingConfirmation() {
		s.status = SessionStatusWaitingConfirmation
		s.processing = false
		s.updatedAt = time.Now()
		view := m.snapshotSessionLocked(s)
		snapshot := m.snapshotForPersistenceLocked(s)
		m.mu.Unlock()
		if cancel != nil {
			cancel()
		}
		m.saveSnapshot(context.Background(), snapshot)
		m.emitEvent(s, Event{
			ID: uuid.NewString(), Type: EventSessionCompleted, SessionID: s.id, CreatedAt: time.Now(), Session: &view,
		})
		return
	}

	s.status = SessionStatusRunning
	s.processing = true
	s.currentRun = cancel
	s.currentRunID = runID
	s.updatedAt = time.Now()
	snapshot := m.snapshotForPersistenceLocked(s)
	m.mu.Unlock()

	if err := m.saveSnapshot(context.Background(), snapshot); err != nil {
		m.stopUndispatchedRun(s, runID)
		return
	}
	m.runSessionWithContext(sessionID, ctx, cancel, runID)
}

func (m *Manager) rejectTask(s *session, taskID string, reason string) {
	m.mu.Lock()
	task, ok := s.tasks[taskID]
	if !ok {
		m.mu.Unlock()
		return
	}

	now := time.Now()
	task.view.Status = TaskStatusCancelled
	task.view.Result = "用户已拒绝执行该操作。"
	if reason = strings.TrimSpace(reason); reason != "" {
		task.view.Result += " " + reason
	}
	task.view.UpdatedAt = now
	s.updatedAt = now
	s.messages = append(s.messages, provider.Message{
		Role:       "tool",
		Content:    task.view.Result,
		ToolCallID: task.toolCall.ID,
	})
	view := task.view
	snapshot := m.snapshotForPersistenceLocked(s)
	m.mu.Unlock()

	m.saveSnapshot(context.Background(), snapshot)
	m.emitTaskEvent(s, EventTaskUpdated, view)
}

func (s *session) hasPendingConfirmation() bool {
	for _, task := range s.tasks {
		if task.view.Status == TaskStatusWaitingConfirm {
			return true
		}
	}
	return false
}
