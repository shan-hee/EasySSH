package runtime

import (
	"github.com/easyssh/server/internal/domain/aichat/provider"
	"github.com/easyssh/shared/aichatui"
)

func (m *Manager) snapshotSession(s *session) SessionView {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.snapshotSessionLocked(s)
}

func (m *Manager) snapshotSessionLocked(s *session) SessionView {
	messages := make([]MessageView, len(s.messageViews))
	copy(messages, s.messageViews)

	tasks := make([]TaskView, 0, len(s.taskOrder))
	for _, taskID := range s.taskOrder {
		if task, ok := s.tasks[taskID]; ok {
			tasks = append(tasks, task.view.Public())
		}
	}

	return SessionView{
		Actor:            s.actor,
		Title:            s.title,
		ID:               s.id,
		Model:            s.model,
		PermissionMode:   s.permissionMode,
		Scope:            s.scope,
		Status:           s.status,
		CreatedAt:        s.createdAt,
		UpdatedAt:        s.updatedAt,
		Messages:         messages,
		Tasks:            tasks,
		UIMessages:       aichatui.BuildMessages(s.messageViews, tasks),
		DefaultTransport: TransportAISDKUI,
	}
}

func (m *Manager) snapshotForPersistenceLocked(s *session) SessionSnapshot {
	tasks := make([]PersistedTask, 0, len(s.taskOrder))
	for _, taskID := range s.taskOrder {
		if task, ok := s.tasks[taskID]; ok {
			tasks = append(tasks, PersistedTask{
				Execution: task.execution,
				ToolCall:  task.toolCall,
				View:      task.view,
			})
		}
	}

	return SessionSnapshot{
		runtimeSession: s,
		ID:             s.id,
		Actor:          s.actor,
		Model:          s.model,
		Title:          s.title,
		PermissionMode: s.permissionMode,
		Scope:          s.scope,
		Status:         s.status,
		CreatedAt:      s.createdAt,
		UpdatedAt:      s.updatedAt,
		Messages:       append([]provider.Message(nil), s.messages...),
		MessageViews:   append([]MessageView(nil), s.messageViews...),
		ContextSummary: s.contextSummary,
		SummaryTurns:   s.contextSummaryTurns,
		Tasks:          tasks,
		TaskOrder:      append([]string(nil), s.taskOrder...),
	}
}

func sessionListItemFromSnapshot(snapshot SessionSnapshot, query string) SessionListItem {
	title, customTitle := aichatui.SessionDisplayTitle(snapshot.Title, snapshot.MessageViews, "新会话")

	return SessionListItem{
		Actor:          snapshot.Actor,
		Preview:        aichatui.SessionSearchPreview(snapshot.MessageViews, query),
		ID:             snapshot.ID,
		Model:          snapshot.Model,
		PermissionMode: snapshot.PermissionMode,
		Status:         snapshot.Status,
		Scope:          snapshot.Scope,
		Title:          title,
		CustomTitle:    customTitle,
		MessageCount:   len(snapshot.MessageViews),
		TaskCount:      len(snapshot.Tasks),
		CreatedAt:      snapshot.CreatedAt,
		UpdatedAt:      snapshot.UpdatedAt,
	}
}
