package runtime

import (
	"time"

	"github.com/google/uuid"
)

func (m *Manager) cleanupLoop() {
	ticker := time.NewTicker(m.cleanupGap)
	defer ticker.Stop()

	for {
		select {
		case <-m.lifetime.Done():
			return
		case <-ticker.C:
		}
		m.cleanupExpired(time.Now())
	}
}

func (m *Manager) cleanupExpired(now time.Time) {
	type expiredSession struct {
		session *session
		view    SessionView
		subs    []chan Event
	}

	expired := make([]expiredSession, 0)

	m.mu.Lock()
	for id, s := range m.sessions {
		// Expire idle sessions only; active runs may wait indefinitely for model output.
		if !s.saving && !s.processing && s.activeToolRuns == 0 && (s.closed || now.Sub(s.updatedAt) > m.ttl) {
			s.closed = true
			s.status = SessionStatusClosed
			s.processing = false
			cancel := s.currentRun
			toolCancel := s.toolRunCancel
			s.currentRun = nil
			s.currentRunID = ""
			s.toolRunCtx = nil
			s.toolRunCancel = nil
			s.toolRunID = ""
			s.activeToolRuns = 0
			s.updatedAt = now
			if cancel != nil {
				cancel()
			}
			if toolCancel != nil {
				toolCancel()
			}
			expired = append(expired, expiredSession{
				session: s,
				view:    m.snapshotSessionLocked(s),
				subs:    cloneSubscribersLocked(s),
			})
			s.subscribers = make(map[string]chan Event)
			delete(m.sessions, id)
		}
	}
	m.mu.Unlock()

	for _, item := range expired {
		if item.session.storageErr == nil {
			m.emitToSubscribers(item.subs, Event{
				ID:        uuid.NewString(),
				Type:      EventSessionCompleted,
				SessionID: item.session.id,
				CreatedAt: time.Now(),
				Session:   &item.view,
			})
		}

		for _, ch := range item.subs {
			close(ch)
		}
	}
}
