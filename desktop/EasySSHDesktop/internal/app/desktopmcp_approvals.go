package app

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"time"

	"github.com/google/uuid"
)

type DesktopMCPApproval struct {
	ID            string         `json:"id"`
	ClientID      string         `json:"client_id"`
	ClientName    string         `json:"client_name"`
	ClientApp     string         `json:"client_app"`
	SessionID     string         `json:"session_id"`
	ServerID      string         `json:"server_id"`
	ServerName    string         `json:"server_name"`
	ServerTarget  string         `json:"server_target"`
	ToolName      string         `json:"tool_name"`
	OperationType string         `json:"operation_type"`
	RiskLevel     string         `json:"risk_level"`
	Summary       string         `json:"summary"`
	Payload       map[string]any `json:"payload"`
	Status        string         `json:"status"`
	RequestedAt   string         `json:"requested_at"`
	ExpiresAt     string         `json:"expires_at"`
	ResolvedAt    string         `json:"resolved_at,omitempty"`
}

type DesktopMCPDecision struct {
	RequestID string `json:"request_id"`
	Decision  string `json:"decision"`
}

type mcpGrant struct {
	server, tool, version string
	revision              int64
}

type mcpPending struct {
	request DesktopMCPApproval
	session *mcpSession
	grant   mcpGrant
	ctx     context.Context
	done    chan struct{}
}

func (s *DesktopMCPService) ListPendingApprovals() []DesktopMCPApproval {
	s.mu.Lock()
	defer s.mu.Unlock()
	list := make([]DesktopMCPApproval, 0, len(s.pending))
	for _, p := range s.pending {
		list = append(list, p.request)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].RequestedAt < list[j].RequestedAt })
	return list
}

func (s *DesktopMCPService) resolveLocked(p *mcpPending, status string) {
	if s.pending[p.request.ID] != p {
		return
	}
	delete(s.pending, p.request.ID)
	p.request.Status = status
	p.request.ResolvedAt = desktopTaskNow()
	close(p.done)
	s.emit("approval-resolved", p.request)
	s.emit("status-changed", s.statusLocked())
}

func (s *DesktopMCPService) RespondApproval(input DesktopMCPDecision) (DesktopMCPApproval, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p := s.pending[input.RequestID]
	if p == nil || p.ctx.Err() != nil || !s.authorizedLocked(p.session) {
		return DesktopMCPApproval{}, errors.New("approval is no longer pending")
	}
	switch input.Decision {
	case "deny":
		s.resolveLocked(p, "denied")
	case "allow_once":
		s.resolveLocked(p, "approved_once")
	case "allow_session":
		p.session.grants[p.grant] = true
		s.resolveLocked(p, "approved_session")
	default:
		return DesktopMCPApproval{}, errors.New("invalid approval decision")
	}
	return p.request, nil
}

func (s *DesktopMCPService) approve(parent context.Context, sess *mcpSession, op *mcpOperation) error {
	if op.spec.AllowedInReadOnly || sess.client.PermissionMode == "full_control" {
		return nil
	}
	if sess.client.PermissionMode != "ask" {
		return errMCPAccess
	}
	grant := mcpGrant{server: op.serverID, revision: op.revision, tool: op.spec.Name, version: op.script.ID + ":" + op.script.Version}
	ctx, cancel := context.WithTimeout(parent, 2*time.Minute)
	defer cancel()
	deadline, _ := ctx.Deadline()
	s.mu.Lock()
	if !s.authorizedLocked(sess) || ctx.Err() != nil {
		s.mu.Unlock()
		return errMCPAccess
	}
	if sess.grants[grant] {
		s.mu.Unlock()
		return nil
	}
	if len(s.pending) >= 32 {
		s.mu.Unlock()
		return errors.New("too many pending approvals")
	}
	request := DesktopMCPApproval{ID: uuid.NewString(), ClientID: sess.client.ID, ClientName: sess.client.Name, ClientApp: sess.client.ClientApp, SessionID: sess.id,
		ServerID: op.serverID, ServerName: op.server.Name, ServerTarget: fmt.Sprintf("%s@%s:%d", op.server.Username, op.server.Host, op.server.Port),
		ToolName: op.spec.Name, OperationType: op.spec.operation, RiskLevel: "high", Summary: op.summary(), Payload: op.payload(),
		Status: "pending", RequestedAt: desktopTaskNow(), ExpiresAt: deadline.UTC().Format(time.RFC3339Nano)}
	p := &mcpPending{request: request, session: sess, ctx: ctx, done: make(chan struct{}), grant: grant}
	s.pending[request.ID] = p
	s.emit("approval-requested", request)
	s.emit("status-changed", s.statusLocked())
	s.mu.Unlock()
	if s.window != nil && (!s.window.IsVisible() || s.window.IsMinimised()) {
		s.focusApprovals()
	}
	select {
	case <-ctx.Done():
		s.mu.Lock()
		status := "canceled"
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			status = "timed_out"
		}
		s.resolveLocked(p, status)
		s.mu.Unlock()
	case <-p.done:
	}
	switch p.request.Status {
	case "approved_once", "approved_session":
		return parent.Err()
	}
	return fmt.Errorf("MCP approval %s", p.request.Status)
}

func (s *DesktopMCPService) focusApprovals() {
	s.show()
	s.emit("focus-approvals", map[string]string{})
}
