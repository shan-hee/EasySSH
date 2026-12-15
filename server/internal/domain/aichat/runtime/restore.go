package runtime

import (
	"context"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/domain/aichat/provider"
	"github.com/easyssh/shared/aichatui"
	"github.com/easyssh/shared/aipermission"
)

func (m *Manager) getOrRestoreSession(ctx context.Context, sessionID string) (*session, error) {
	actor, err := access.RequireAIActor(ctx)
	if err != nil {
		return nil, err
	}
	m.mu.RLock()
	s := m.sessions[sessionID]
	if s != nil && sameConversationActor(s.actor, actor) && s.storageErr == nil {
		m.mu.RUnlock()
		return s, nil
	}
	m.mu.RUnlock()
	cached, unlock := m.lockSessionStorage(sessionID)
	defer unlock()
	if cached != nil {
		if !sameConversationActor(cached.actor, actor) {
			return nil, ErrSessionNotFound
		}
		if cached.storageErr == nil {
			return cached, nil
		}
		if cached.processing || cached.activeToolRuns > 0 || cached.saving {
			return nil, cached.storageErr
		}
		m.discardSessionLocked(cached)
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if m.store == nil {
		return nil, ErrSessionNotFound
	}

	snapshot, err := m.store.Get(ctx, actor, sessionID)
	if err != nil {
		return nil, err
	}
	return m.restoreSnapshotLocked(ctx, snapshot)
}

func (m *Manager) restoreSnapshotLocked(ctx context.Context, snapshot *SessionSnapshot) (*session, error) {
	if snapshot == nil || snapshot.Status == SessionStatusClosed {
		return nil, ErrSessionNotFound
	}

	if normalizeRestoredSnapshot(snapshot) {
		if err := persistSnapshot(ctx, m.store, *snapshot); err != nil {
			return nil, err
		}
	}

	if existing, ok := m.sessions[snapshot.ID]; ok {
		if !sameConversationActor(existing.actor, snapshot.Actor) {
			return nil, ErrSessionNotFound
		}
		return existing, nil
	}

	s := &session{
		id:             snapshot.ID,
		actor:          snapshot.Actor,
		model:          snapshot.Model,
		title:          snapshot.Title,
		permissionMode: normalizePermissionMode(snapshot.PermissionMode),
		scope:          aipermission.NormalizeScope(snapshot.Scope),
		status:         snapshot.Status,
		createdAt:      snapshot.CreatedAt,
		updatedAt:      snapshot.UpdatedAt,
		messages:       append([]provider.Message(nil), snapshot.Messages...),
		messageViews:   append([]MessageView(nil), snapshot.MessageViews...),
		tasks:          make(map[string]*taskState),
		taskOrder:      append([]string(nil), snapshot.TaskOrder...),
		subscribers:    make(map[string]chan Event),

		contextSummary:      snapshot.ContextSummary,
		contextSummaryTurns: snapshot.SummaryTurns,
	}

	for _, persistedTask := range snapshot.Tasks {
		spec, _ := m.sessionToolSpec(s, persistedTask.View.ToolName)
		s.tasks[persistedTask.View.ID] = &taskState{
			execution: persistedTask.Execution,
			spec:      spec,
			toolCall:  persistedTask.ToolCall,
			view:      persistedTask.View,
		}
	}

	m.sessions[s.id] = s

	return s, nil
}

func normalizeRestoredSnapshot(snapshot *SessionSnapshot) bool {
	interrupted := snapshot.Status == SessionStatusRunning
	for _, task := range snapshot.Tasks {
		if task.View.Status == TaskStatusRunning || task.View.Status == TaskStatusQueued {
			interrupted = true
		}
	}
	if !interrupted {
		return false
	}
	snapshot.Status = SessionStatusIdle

	answers := toolMessageIndices(snapshot.Messages)

	for i := range snapshot.Tasks {
		task := &snapshot.Tasks[i]

		next := aichatui.StatusAfterInterruption(task.View.Status)
		if next == task.View.Status {
			continue
		}
		task.View.Status = next
		switch next {
		case TaskStatusUnknown:

			task.View.Error = "执行中断，远端结果未知；先核对，不能直接重试。"

		case TaskStatusCancelled:
			task.View.Result = "操作未开始，本轮已停止。"
		}

		content := task.View.Result
		if task.View.Status == TaskStatusUnknown {
			content = task.View.Error + "\n" + content
		}

		if index, found := answers[task.ToolCall.ID]; found {
			snapshot.Messages[index].Content = content
		} else {
			answers[task.ToolCall.ID] = len(snapshot.Messages)

			snapshot.Messages = append(snapshot.Messages, provider.Message{Role: "tool", Content: content, ToolCallID: task.ToolCall.ID})
		}
	}
	return true
}
