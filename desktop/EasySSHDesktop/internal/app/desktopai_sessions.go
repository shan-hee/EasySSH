package app

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"github.com/easyssh/shared/aipermission"
)

func (s *DesktopAIService) GetLatestSession(scope *DesktopAISessionScope) (*DesktopAICreateSessionResponse, error) {
	params := DesktopAIListSessionsParams{Page: 1, Limit: 1}
	if normalizedScope := desktopAIScopeFromShared(aipermission.NormalizeScopePointer(desktopAISharedScope(scope))); normalizedScope != nil {
		params.ScopeKind = normalizedScope.Kind
		params.TerminalSessionID = normalizedScope.TerminalSessionID
		params.ServerID = normalizedScope.ServerID
	}
	result, err := s.ListSessions(params)
	if err != nil {
		return nil, err
	}
	if len(result.Items) == 0 {
		return nil, nil
	}
	response, err := s.GetSession(result.Items[0].ID)
	if err != nil {
		return nil, err
	}
	return &response, nil
}

func (s *DesktopAIService) GetSession(id string) (DesktopAICreateSessionResponse, error) {
	record, err := s.loadHistorySession(strings.TrimSpace(id))
	if err != nil {
		return DesktopAICreateSessionResponse{}, err
	}
	view := record.toView()
	return DesktopAICreateSessionResponse{
		SessionID:        view.ID,
		Session:          view,
		DefaultTransport: view.DefaultTransport,
	}, nil
}

func (s *DesktopAIService) CreateSession(input DesktopAICreateSessionInput) (DesktopAICreateSessionResponse, error) {
	desktopAISyncMu.RLock()
	defer desktopAISyncMu.RUnlock()
	s.sessionMu.Lock()
	defer s.sessionMu.Unlock()
	configSpaceID, err := s.configSpace("")
	if err != nil {
		return DesktopAICreateSessionResponse{}, err
	}
	config, err := s.loadSpaceConfig(configSpaceID)
	if err != nil {
		return DesktopAICreateSessionResponse{}, err
	}

	model := strings.TrimSpace(input.Model)
	if model == "" {
		models := config.Models
		if len(models) > 0 {
			model = models[0]
		}
	}
	if model == "" {
		model = "default"
	}

	permissionMode := normalizeDesktopAIPermission(input.PermissionMode)
	now := time.Now().UTC().Format(desktopAITimeLayout)
	record := desktopAISessionRecord{
		ConfigSpaceID:  configSpaceID,
		ID:             newDesktopAIID("ai-session"),
		Title:          "",
		CustomTitle:    false,
		Model:          model,
		PermissionMode: permissionMode,
		Scope:          desktopAIScopeFromShared(aipermission.NormalizeScopePointer(desktopAISharedScope(input.Scope))),
		Status:         DesktopAISessionIdle,
		Messages:       []DesktopAIMessageView{},
		Tasks:          []DesktopAITaskView{},
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if err := s.saveSession(record); err != nil {
		return DesktopAICreateSessionResponse{}, err
	}

	if err := s.enrollNewSyncSession(record.ID); err != nil {
		return DesktopAICreateSessionResponse{}, err
	}
	view := record.toView()
	return DesktopAICreateSessionResponse{
		SessionID:        view.ID,
		Session:          view,
		DefaultTransport: view.DefaultTransport,
	}, nil
}

func (s *DesktopAIService) CancelSession(id string) (map[string]bool, error) {
	desktopAISyncMu.RLock()
	defer desktopAISyncMu.RUnlock()
	id = strings.TrimSpace(id)
	cancelled := s.cancelAIRequest(id)
	s.cancelDesktopConfirmedRun(id)
	s.sessionMu.Lock()
	defer s.sessionMu.Unlock()
	if s.hasActiveAIRequest(id) {
		return nil, errors.New("another AI turn started while canceling")
	}
	record, err := s.loadIdleAISession(id)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC().Format(desktopAITimeLayout)
	if cancelled || record.Status == DesktopAISessionRunning || record.Status == DesktopAISessionWaitingConfirmation {
		markDesktopAIRunStopped(&record, now)
	}
	record.Status = DesktopAISessionIdle
	record.UpdatedAt = now
	cancelDesktopAIActiveTasks(&record, now)
	if err := s.saveSession(record); err != nil {
		return nil, err
	}
	s.emitAISessionSnapshot(record)
	return map[string]bool{"cancelled": cancelled}, nil
}

func (s *DesktopAIService) RenameSession(id string, title string) (map[string]bool, error) {
	desktopAISyncMu.RLock()
	defer desktopAISyncMu.RUnlock()
	s.sessionMu.Lock()
	defer s.sessionMu.Unlock()
	if s.hasActiveAIRequest(strings.TrimSpace(id)) {
		return nil, errors.New("AI session is busy")
	}
	record, err := s.loadIdleAISession(strings.TrimSpace(id))
	if err != nil {
		return nil, err
	}
	title = strings.TrimSpace(title)
	if title == "" {
		return nil, errors.New("AI session title is required")
	}
	record.Title = title
	record.CustomTitle = true
	record.UpdatedAt = time.Now().UTC().Format(desktopAITimeLayout)
	if err := s.saveSession(record); err != nil {
		return nil, err
	}
	return map[string]bool{"updated": true}, nil
}

func (s *DesktopAIService) DeleteSession(id string) error {
	desktopAISyncMu.RLock()
	defer desktopAISyncMu.RUnlock()
	id = strings.TrimSpace(id)
	if id == "" {
		return errors.New("AI session id is required")
	}
	s.cancelAIRequest(id)
	s.cancelDesktopConfirmedRun(id)
	s.sessionMu.Lock()
	defer s.sessionMu.Unlock()
	if s.hasActiveAIRequest(id) {
		return errors.New("AI session is busy")
	}
	if _, err := s.loadIdleAISession(id); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	database, err := s.database()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	tx, err := database.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := deleteDesktopAISession(ctx, tx, id); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *DesktopAIService) CloseSession(id string) error {
	desktopAISyncMu.RLock()
	defer desktopAISyncMu.RUnlock()
	id = strings.TrimSpace(id)
	if id == "" {
		return errors.New("AI session id is required")
	}

	s.cancelAIRequest(id)
	s.cancelDesktopConfirmedRun(id)
	s.sessionMu.Lock()
	defer s.sessionMu.Unlock()
	if s.hasActiveAIRequest(id) {
		return errors.New("another AI turn started while canceling")
	}
	record, err := s.loadIdleAISession(id)
	if err != nil {
		return err
	}
	now := time.Now().UTC().Format(desktopAITimeLayout)
	record.Status = DesktopAISessionClosed
	record.UpdatedAt = now
	cancelDesktopAIActiveTasks(&record, now)
	if err := s.saveSession(record); err != nil {
		return err
	}
	s.emitAISessionSnapshot(record)
	return nil
}
