package runtime

import (
	"context"
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/shared/aichatui"
	"github.com/easyssh/shared/aipermission"
	"github.com/google/uuid"
)

func (m *Manager) CreateSession(ctx context.Context, input CreateSessionInput) (*SessionView, error) {
	if err := m.beginOperation(); err != nil {
		return nil, err
	}
	defer m.endOperation()
	actor, err := access.RequireAIActor(ctx)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	sessionID := uuid.NewString()

	s := &session{
		id:             sessionID,
		actor:          actor,
		model:          strings.TrimSpace(input.Model),
		permissionMode: normalizePermissionMode(input.PermissionMode),
		scope:          aipermission.NormalizeScope(input.Scope),
		status:         SessionStatusIdle,
		createdAt:      now,
		updatedAt:      now,
		tasks:          make(map[string]*taskState),
		subscribers:    make(map[string]chan Event),
	}

	m.mu.Lock()
	m.sessions[sessionID] = s
	view := m.snapshotSessionLocked(s)
	snapshot := m.snapshotForPersistenceLocked(s)
	m.mu.Unlock()

	if m.store != nil {
		if err := m.saveSnapshot(ctx, snapshot); err != nil {
			m.mu.Lock()
			delete(m.sessions, sessionID)
			m.mu.Unlock()
			return nil, err
		}
	}
	return &view, nil
}

func (m *Manager) GetSession(ctx context.Context, sessionID string) (*SessionView, error) {
	if err := m.beginOperation(); err != nil {
		return nil, err
	}
	defer m.endOperation()
	s, err := m.getOrRestoreSession(ctx, sessionID)
	if err != nil {
		return nil, err
	}

	view := m.snapshotSession(s)
	return &view, nil
}

func (m *Manager) ListSessions(ctx context.Context, query string, limit, offset int, scope ...SessionScope) ([]SessionListItem, int64, error) {
	if err := m.beginOperation(); err != nil {
		return nil, 0, err
	}
	defer m.endOperation()
	actor, err := access.RequireAIActor(ctx)
	if err != nil {
		return nil, 0, err
	}
	filterScope := aipermission.NormalizeScope(scope...)
	query = aichatui.NormalizeSessionSearch(query)
	if len(query) > aichatui.MaxSessionSearchBytes {
		return nil, 0, aichatui.ErrSessionSearchTooLong
	}
	if m.store != nil {
		// The store owns filtering and pagination across all saved conversations.
		return m.store.List(ctx, actor, query, limit, offset, filterScope)
	}

	m.mu.RLock()
	defer m.mu.RUnlock()

	items := make([]SessionListItem, 0)
	for _, s := range m.sessions {
		if !sameConversationActor(s.actor, actor) {
			continue
		}
		if !aipermission.ScopeMatches(s.scope, filterScope) {
			continue
		}
		snapshot := m.snapshotForPersistenceLocked(s)
		if len(snapshot.MessageViews) == 0 {
			continue
		}
		if !aichatui.SessionMatchesSearch(snapshot.Title, snapshot.MessageViews, query) {
			continue
		}
		items = append(items, sessionListItemFromSnapshot(snapshot, query))
	}

	return paginateSessionListItems(items, limit, offset), int64(len(items)), nil
}

func paginateSessionListItems(items []SessionListItem, limit, offset int) []SessionListItem {
	if items == nil {
		items = []SessionListItem{}
	}

	sort.SliceStable(items, func(i, j int) bool {
		if items[i].UpdatedAt.Equal(items[j].UpdatedAt) {
			return items[i].ID > items[j].ID
		}
		return items[i].UpdatedAt.After(items[j].UpdatedAt)
	})

	if offset < 0 {
		offset = 0
	}
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	if offset >= len(items) {
		return []SessionListItem{}
	}
	end := offset + limit
	if end > len(items) {
		end = len(items)
	}
	return items[offset:end]
}

func (m *Manager) RenameSession(ctx context.Context, sessionID, title string) error {
	if err := m.beginOperation(); err != nil {
		return err
	}
	defer m.endOperation()
	title = strings.TrimSpace(title)
	if title == "" {
		return ErrEmptyMessageContent
	}
	if len([]rune(title)) > 80 {
		title = string([]rune(title)[:80])
	}
	s, err := m.getOrRestoreSession(ctx, sessionID)
	if err != nil {
		return err
	}
	m.mu.Lock()
	if s.closed {
		m.mu.Unlock()
		return ErrSessionClosed
	}
	if s.storageErr != nil {
		err := s.storageErr
		m.mu.Unlock()
		return err
	}
	if s.processing || s.activeToolRuns > 0 {
		m.mu.Unlock()
		return ErrSessionBusy
	}
	s.title, s.updatedAt = title, time.Now()
	snapshot := m.snapshotForPersistenceLocked(s)
	m.mu.Unlock()
	return m.saveSnapshot(ctx, snapshot)
}

func (m *Manager) DeleteSession(ctx context.Context, sessionID string) error {
	if err := m.beginOperation(); err != nil {
		return err
	}
	defer m.endOperation()
	actor, err := access.RequireAIActor(ctx)
	if err != nil {
		return err
	}
	_, unlock := m.lockSessionStorage(sessionID)

	if active := m.sessions[sessionID]; active != nil && sameConversationActor(active.actor, actor) && (active.processing || active.activeToolRuns > 0) {
		unlock()
		return ErrSessionBusy
	}
	// Keep admission and deletion under the same lock.
	storeMissing := false
	if m.store != nil {
		if err := m.store.Delete(ctx, actor, sessionID); err != nil {
			if !errors.Is(err, ErrSessionNotFound) {
				unlock()
				return err
			}
			storeMissing = true
		}
	}

	if s, ok := m.sessions[sessionID]; ok && sameConversationActor(s.actor, actor) {
		cancel := s.currentRun
		toolCancel := s.toolRunCancel
		subs := cloneSubscribersLocked(s)
		delete(m.sessions, sessionID)
		s.subscribers = make(map[string]chan Event)
		s.closed = true
		s.processing = false
		s.currentRun = nil
		s.currentRunID = ""
		s.toolRunCtx = nil
		s.toolRunCancel = nil
		s.toolRunID = ""
		s.activeToolRuns = 0
		unlock()

		if cancel != nil {
			cancel()
		}
		if toolCancel != nil {
			toolCancel()
		}
		for _, ch := range subs {
			close(ch)
		}
		return nil
	}
	unlock()

	if m.store == nil || storeMissing {
		return ErrSessionNotFound
	}
	return nil
}

func (m *Manager) GetLatestActiveSession(ctx context.Context) (*SessionView, error) {
	if err := m.beginOperation(); err != nil {
		return nil, err
	}
	defer m.endOperation()
	actor, err := access.RequireAIActor(ctx)
	if err != nil {
		return nil, err
	}
	if m.store == nil {
		return nil, ErrSessionNotFound
	}
	bounded, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	snapshot, err := m.store.GetLatestActive(bounded, actor)
	if err != nil {
		return nil, err
	}
	s, err := m.getOrRestoreSession(ctx, snapshot.ID)
	if err != nil {
		return nil, err
	}
	view := m.snapshotSession(s)
	return &view, nil
}
