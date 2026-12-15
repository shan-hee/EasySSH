package runtime

import (
	"context"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/shared/aichatui"
	"github.com/easyssh/shared/protocol"
	"github.com/google/uuid"
)

func (m *Manager) Subscribe(ctx context.Context, sessionID string) (<-chan Event, func(), error) {
	if err := m.beginOperation(); err != nil {
		return nil, nil, err
	}
	defer m.endOperation()
	s, err := m.getOrRestoreSession(ctx, sessionID)
	if err != nil {
		return nil, nil, err
	}

	scope := access.Current(ctx)
	requirements := []access.Requirement{{Action: protocol.WorkspaceRead}}
	if scope.Actor().Kind == protocol.Visitor {
		ids, err := scope.ServerIDs(ctx)
		if err != nil {
			return nil, nil, err
		}
		requirements = nil
		for _, id := range ids {
			req := access.Requirement{Action: protocol.AIUse, ServerID: id}
			if scope.Check(ctx, req) == nil {
				requirements = append(requirements, req)
			}
		}
		if len(requirements) == 0 {
			return nil, nil, access.ErrForbidden
		}
	}
	lease, err := scope.OpenWork(ctx, access.Task, requirements...)
	if err != nil {
		return nil, nil, err
	}
	subID := uuid.NewString()
	ch := make(chan Event, 128)

	m.mu.Lock()
	if s.closed {
		m.mu.Unlock()
		close(ch)
		lease.Close(ErrSessionClosed)
		return nil, nil, ErrSessionClosed
	}
	s.subscribers[subID] = ch
	snapshot := m.snapshotSessionLocked(s)

	ch <- Event{
		ID:        uuid.NewString(),
		Type:      EventSessionStarted,
		SessionID: s.id,
		CreatedAt: time.Now(),
		Session:   &snapshot,
	}
	m.mu.Unlock()

	closeSubscription := func() {
		defer lease.Close(nil)
		m.mu.Lock()
		defer m.mu.Unlock()
		if _, ok := s.subscribers[subID]; !ok {
			return
		}
		delete(s.subscribers, subID)
		close(ch)
	}

	stop := context.AfterFunc(lease.Context(), closeSubscription)
	unsubscribe := func() { stop(); closeSubscription() }
	return ch, unsubscribe, nil
}

func (m *Manager) emitTaskEvent(s *session, eventType EventType, task TaskView) {
	task = task.Public()
	m.emitEvent(s, Event{
		ID:        uuid.NewString(),
		Type:      eventType,
		SessionID: s.id,
		CreatedAt: time.Now(),
		Task:      &task,
		UIMessage: aichatui.TaskMessagePtr(task),
	})
}

func (m *Manager) uiMessageForAssistantDelta(s *session, messageID string) *UIMessage {
	m.mu.RLock()
	defer m.mu.RUnlock()

	for _, message := range s.messageViews {
		if message.ID == messageID {
			uiMessage := aichatui.AssistantMessage(message, true)
			return &uiMessage
		}
	}

	return nil
}

func (m *Manager) uiMessageForAssistantMessage(s *session, messageID string) *UIMessage {
	m.mu.RLock()
	defer m.mu.RUnlock()

	for _, message := range s.messageViews {
		if message.ID == messageID {
			uiMessage := aichatui.AssistantMessage(message, false)
			if len(uiMessage.Parts) == 0 {
				return nil
			}
			return &uiMessage
		}
	}

	return nil
}

func (m *Manager) emitEvent(s *session, event Event) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	if s.closed || s.storageErr != nil && event.Type != EventError {
		return
	}
	if event.Session != nil {
		view := m.snapshotSessionLocked(s)
		event.Session = &view
	}
	// Keep delivery under the lock so unsubscribe cannot close a channel
	// between copying the subscribers and sending to it.
	m.emitToSubscribers(cloneSubscribersLocked(s), event)
}

func (m *Manager) emitToSubscribers(subs []chan Event, event Event) {
	for _, ch := range subs {
		select {
		case ch <- event:
		default:
		}
	}
}

func cloneSubscribersLocked(s *session) []chan Event {
	result := make([]chan Event, 0, len(s.subscribers))
	for _, ch := range s.subscribers {
		result = append(result, ch)
	}
	return result
}
