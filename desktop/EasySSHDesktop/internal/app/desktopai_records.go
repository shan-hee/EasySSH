package app

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"github.com/easyssh/shared/aichatui"
)

type desktopAISessionRecord struct {
	ExecutionOrigins map[string]desktopAIExecutionOrigin
	ConfigSpaceID    string
	ID               string
	Title            string
	CustomTitle      bool
	Model            string
	PermissionMode   DesktopAIPermissionMode
	Scope            *DesktopAISessionScope
	Status           DesktopAISessionStatus
	Messages         []DesktopAIMessageView
	Tasks            []DesktopAITaskView
	CreatedAt        string
	UpdatedAt        string
}

func (s *DesktopAIService) database() (*sql.DB, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return nil, errors.New("AI service is shut down")
	}

	if s.db != nil {
		return s.db, nil
	}

	database, err := openDesktopDatabase()
	if err != nil {
		return nil, err
	}

	s.db = database
	return s.db, nil
}

func (s *DesktopAIService) loadSession(id string) (desktopAISessionRecord, error) {
	database, err := s.database()
	if err != nil {
		return desktopAISessionRecord{}, err
	}
	if id == "" {
		return desktopAISessionRecord{}, errors.New("AI session id is required")
	}

	desktopInstanceFilesMu.RLock()
	defer desktopInstanceFilesMu.RUnlock()
	tx, err := database.BeginTx(context.Background(), &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return desktopAISessionRecord{}, err
	}
	defer tx.Rollback()
	record, err := loadDesktopAISession(tx, id)
	if err != nil {
		return desktopAISessionRecord{}, err
	}
	if err := tx.Commit(); err != nil {
		return desktopAISessionRecord{}, err
	}
	s.mu.Lock()
	if request := s.activeRequests[id]; request != nil {
		for index := range record.Tasks {
			if output, ok := request.CommandOutputs[record.Tasks[index].ID]; ok {
				record.Tasks[index].CommandOutput = output
			}
		}
	}
	s.mu.Unlock()
	if !record.CustomTitle {
		record.Title = defaultDesktopAISessionTitle(record.Messages)
	}
	return record, nil
}

func (s *DesktopAIService) saveSessionRaw(ctx context.Context, record desktopAISessionRecord) error {
	database, err := s.database()
	if err != nil {
		return err
	}
	saveCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	desktopInstanceFilesMu.RLock()
	defer desktopInstanceFilesMu.RUnlock()
	tx, err := database.BeginTx(saveCtx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := saveDesktopAISession(saveCtx, tx, record); err != nil {
		return err
	}
	return tx.Commit()
}

func normalizeDesktopAIListParams(params DesktopAIListSessionsParams) DesktopAIListSessionsParams {
	if params.Page < 1 {
		params.Page = 1
	}
	if params.Limit < 1 {
		params.Limit = 30
	}
	if params.Limit > 100 {
		params.Limit = 100
	}
	params.Q = aichatui.NormalizeSessionSearch(params.Q)
	params.ScopeKind = strings.ToLower(strings.TrimSpace(params.ScopeKind))
	params.TerminalSessionID = strings.TrimSpace(params.TerminalSessionID)
	params.ServerID = strings.TrimSpace(params.ServerID)
	if params.ScopeKind == "" && (params.TerminalSessionID != "" || params.ServerID != "") {
		params.ScopeKind = "terminal"
	}
	if !strings.EqualFold(params.ScopeKind, "terminal") {
		params.ScopeKind = ""
		params.TerminalSessionID = ""
		params.ServerID = ""
	}
	return params
}

func buildDesktopAIWhere(params DesktopAIListSessionsParams) (string, []any) {
	params = normalizeDesktopAIListParams(params)
	clauses := []string{"message_count > 0"}
	args := make([]any, 0)

	if params.ScopeKind != "" {
		clauses = append(clauses, "scope_kind = ?")
		args = append(args, params.ScopeKind)
	}
	if params.TerminalSessionID != "" {
		clauses = append(clauses, "scope_terminal_session_id = ?")
		args = append(args, params.TerminalSessionID)
	}
	if params.ServerID != "" {
		clauses = append(clauses, "scope_server_id = ?")
		args = append(args, params.ServerID)
	}

	if params.Q != "" {
		like := aichatui.SessionSearchPattern(params.Q)
		clauses = append(clauses, "(title_folded LIKE ? ESCAPE '!' OR search_folded LIKE ? ESCAPE '!')")
		args = append(args, like, like)
	}
	return strings.Join(clauses, " AND "), args
}
