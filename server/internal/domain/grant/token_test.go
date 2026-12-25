package grant

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/domain/operationrecord"
	"github.com/easyssh/shared/protocol"
	"github.com/google/uuid"
)

func TestAutomationTokenUsesGrantWithoutChangingLegacySessions(t *testing.T) {
	s, ctx, owner, input, otherServerID := grantActivityFixture(t)
	serverID := input.Resources[0].ServerID
	g, err := s.Create(ctx, owner, input)
	if err != nil {
		t.Fatal(err)
	}
	view, raw, err := s.CreateToken(ctx, owner, CreateTokenInput{Name: "agent", GrantID: g.Grant.ID, ExpiresAt: new(time.Now().Add(time.Hour))})
	if err != nil {
		t.Fatal(err)
	}
	var sessions int64
	if err := s.db.Model(&Session{}).Count(&sessions).Error; err != nil || sessions != 0 {
		t.Fatalf("token changed legacy sessions: count=%d err=%v", sessions, err)
	}
	var stored AutomationToken
	if err := s.db.First(&stored, "session_id = ?", view.SessionID).Error; err != nil {
		t.Fatal(err)
	}
	if stored.TokenHash == raw || stored.TokenHash != digest(raw) {
		t.Fatal("authentication must use the token digest")
	}
	if stored.TokenCipher == nil || *stored.TokenCipher == raw || strings.Contains(*stored.TokenCipher, raw) {
		t.Fatal("viewable token copy must be encrypted")
	}
	if err := s.db.Model(&stored).Update("last_seen_at", time.Now().Add(-2*time.Hour)).Error; err != nil {
		t.Fatal(err)
	}
	scope, err := s.AuthenticateToken(ctx, raw)
	if err != nil {
		t.Fatalf("automation must survive visitor idle timeout: %v", err)
	}
	if scope.IsOwner() || scope.Actor().GrantID != g.Grant.ID.String() {
		t.Fatal("token must retain restricted grant authority")
	}
	if err := scope.Check(ctx, access.Requirement{Action: protocol.FilesList, ServerID: serverID.String()}); err != nil {
		t.Fatal(err)
	}
	if err := scope.Check(ctx, access.Requirement{Action: protocol.FilesWrite, ServerID: serverID.String()}); !errors.Is(err, access.ErrForbidden) {
		t.Fatalf("unexpected write permission: %v", err)
	}
	if err := scope.Check(ctx, access.Requirement{Action: protocol.FilesList, ServerID: otherServerID.String()}); !errors.Is(err, access.ErrForbidden) {
		t.Fatalf("unexpected access to another server: %v", err)
	}
	if _, err := s.Authenticate(ctx, "", raw, "", "", false); err == nil {
		t.Fatal("automation token accepted as a desktop credential")
	}
	if _, err := s.Restore(ctx, scope.Actor()); err != nil {
		t.Fatalf("durable job cannot restore credential: %v", err)
	}
	items, err := s.ListTokens(ctx, owner)
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(items)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || !items[0].Active || strings.Contains(string(encoded), raw) || strings.Contains(string(encoded), stored.TokenHash) {
		t.Fatal("invalid public token metadata")
	}
	lease, err := scope.OpenWork(ctx, access.Connection, access.Requirement{Action: protocol.FilesList, ServerID: serverID.String()})
	if err != nil {
		t.Fatal(err)
	}
	defer lease.Close(nil)
	if err := s.RevokeToken(ctx, owner, view.SessionID); err != nil {
		t.Fatal(err)
	}
	select {
	case <-lease.Context().Done():
	default:
		t.Fatal("revocation did not interrupt running work")
	}
	if _, err := s.AuthenticateToken(ctx, raw); !errors.Is(err, access.ErrRevoked) {
		t.Fatalf("revoked token accepted: %v", err)
	}
	if _, err := s.Restore(ctx, scope.Actor()); !errors.Is(err, access.ErrRevoked) {
		t.Fatalf("revoked queued identity restored: %v", err)
	}
}

func TestAutomationTokenInvalidatedByGrantVersion(t *testing.T) {
	s, ctx, owner, input, _ := grantActivityFixture(t)
	g, err := s.Create(ctx, owner, input)
	if err != nil {
		t.Fatal(err)
	}
	_, raw, err := s.CreateToken(ctx, owner, CreateTokenInput{Name: "agent", GrantID: g.Grant.ID, ExpiresAt: new(time.Now().Add(time.Hour))})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Update(ctx, owner, g.Grant.ID, g.Grant.Version, input); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AuthenticateToken(ctx, raw); !errors.Is(err, access.ErrRevoked) {
		t.Fatalf("old grant version remained usable: %v", err)
	}
	items, err := s.ListTokens(ctx, owner)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || items[0].Active {
		t.Fatal("invalidated token still shown as active")
	}
}

func TestInlineTokenAuthorizationIsAtomicAndNotAShare(t *testing.T) {
	s, ctx, owner, input, second := grantActivityFixture(t)
	input.Resources[0].Actions = []protocol.Action{protocol.FilesRead}
	input.Resources = append(input.Resources, protocol.GrantResourceInput{ServerID: second, Actions: []protocol.Action{protocol.MonitorRead}})
	view, raw, err := s.CreateToken(ctx, owner, CreateTokenInput{Name: "external agent", Authorization: &input, ExpiresAt: new(time.Now().Add(time.Hour))})
	if err != nil {
		t.Fatal(err)
	}
	scope, err := s.AuthenticateToken(ctx, raw)
	if err != nil {
		t.Fatal(err)
	}
	if err := scope.Check(ctx, access.Requirement{Action: protocol.FilesRead, ServerID: input.Resources[0].ServerID.String()}); err != nil {
		t.Fatal(err)
	}
	if err := scope.Check(ctx, access.Requirement{Action: protocol.TerminalConnect, ServerID: second.String()}); !errors.Is(err, access.ErrForbidden) {
		t.Fatal(err)
	}
	var g Grant
	if err := s.db.First(&g, "id = ?", view.GrantID).Error; err != nil {
		t.Fatal(err)
	}
	if g.Purpose != "automation" {
		t.Fatal("unexpected grant purpose")
	}
	if _, count, err := s.List(ctx, owner, 100, 0); err != nil || count != 0 {
		t.Fatalf("machine authorization listed as share: count=%d err=%v", count, err)
	}
	if _, err := s.RotateSecret(ctx, owner, g.ID); !errors.Is(err, access.ErrForbidden) {
		t.Fatalf("machine grant became a share link: %v", err)
	}
	var before int64
	if err := s.db.Model(&Grant{}).Count(&before).Error; err != nil {
		t.Fatal(err)
	}
	invalid := input
	invalid.Resources = []protocol.GrantResourceInput{{ServerID: uuid.New(), Actions: []protocol.Action{protocol.FilesRead}}}
	if _, _, err := s.CreateToken(ctx, owner, CreateTokenInput{Name: "invalid", Authorization: &invalid, ExpiresAt: new(time.Now().Add(time.Hour))}); err == nil {
		t.Fatal("missing server accepted")
	}
	var after int64
	if err := s.db.Model(&Grant{}).Count(&after).Error; err != nil {
		t.Fatal(err)
	}
	if before != after {
		t.Fatal("failed issuance left an orphan grant")
	}
}

func TestAutomationTokenRevealAndRotate(t *testing.T) {
	s, ctx, owner, input, _ := grantActivityFixture(t)
	view, raw, err := s.CreateToken(ctx, owner, CreateTokenInput{Name: "agent", Authorization: &input, ExpiresAt: new(time.Now().Add(time.Hour))})
	if err != nil {
		t.Fatal(err)
	}
	if shown, err := s.RevealToken(ctx, owner, view.SessionID); err != nil || shown != raw {
		t.Fatalf("issued token not viewable: %v", err)
	}
	var reveals []operationrecord.OperationRecord
	if err := s.db.Where("action = ? AND source_table = ?", "token_reveal", "configuration_changes").Find(&reveals).Error; err != nil {
		t.Fatal(err)
	}
	if len(reveals) != 1 || reveals[0].Actor != owner.Actor() || !strings.Contains(reveals[0].DetailJSON, view.SessionID.String()) {
		t.Fatalf("viewing a token must leave an attributed record: %+v", reveals)
	}
	rotated, err := s.RotateToken(ctx, owner, view.SessionID)
	if err != nil || rotated == raw {
		t.Fatalf("rotation did not replace the value: %v", err)
	}
	if _, err := s.AuthenticateToken(ctx, raw); !errors.Is(err, access.ErrUnauthenticated) {
		t.Fatalf("old value still accepted: %v", err)
	}
	scope, err := s.AuthenticateToken(ctx, rotated)
	if err != nil || scope.Actor().SessionID != view.SessionID.String() {
		t.Fatalf("rotated token must keep its identity: %v", err)
	}
	if shown, err := s.RevealToken(ctx, owner, view.SessionID); err != nil || shown != rotated {
		t.Fatalf("view did not follow rotation: %v", err)
	}
	if err := s.db.Model(&AutomationToken{}).Where("session_id = ?", view.SessionID).Update("token_cipher", nil).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.RevealToken(ctx, owner, view.SessionID); !errors.Is(err, ErrTokenNotStored) {
		t.Fatalf("token without a stored copy: %v", err)
	}
	if items, err := s.ListTokens(ctx, owner); err != nil || len(items) != 1 || items[0].Viewable || !items[0].Editable {
		t.Fatalf("unexpected view flags: %+v %v", items, err)
	}
	if _, err := s.AuthenticateToken(ctx, rotated); err != nil {
		t.Fatalf("legacy token without a stored copy must still authenticate: %v", err)
	}
	recovered, err := s.RotateToken(ctx, owner, view.SessionID)
	if err != nil {
		t.Fatalf("legacy token must be rotatable: %v", err)
	}
	if shown, err := s.RevealToken(ctx, owner, view.SessionID); err != nil || shown != recovered {
		t.Fatalf("legacy token rotation must store a viewable copy: %v", err)
	}
	if err := s.RevokeToken(ctx, owner, view.SessionID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RotateToken(ctx, owner, view.SessionID); !errors.Is(err, access.ErrRevoked) {
		t.Fatalf("revoked token rotated: %v", err)
	}
	if _, err := s.RevealToken(ctx, owner, view.SessionID); !errors.Is(err, access.ErrRevoked) {
		t.Fatalf("revoked token revealed: %v", err)
	}
}

func TestAutomationGrantEditKeepsItsToken(t *testing.T) {
	s, ctx, owner, input, _ := grantActivityFixture(t)
	serverID := input.Resources[0].ServerID.String()
	view, raw, err := s.CreateToken(ctx, owner, CreateTokenInput{Name: "agent", Authorization: &input, ExpiresAt: new(time.Now().Add(time.Hour))})
	if err != nil {
		t.Fatal(err)
	}
	detail, err := s.Detail(ctx, owner, view.GrantID)
	if err != nil {
		t.Fatal(err)
	}
	oldScope, err := s.AuthenticateToken(ctx, raw)
	if err != nil {
		t.Fatal(err)
	}
	lease, err := oldScope.OpenWork(ctx, access.Connection, access.Requirement{Action: protocol.FilesList, ServerID: serverID})
	if err != nil {
		t.Fatal(err)
	}
	defer lease.Close(nil)
	edited := input
	edited.Name = "renamed agent"
	expires := time.Now().Add(48 * time.Hour).UTC()
	edited.ExpiresAt = &expires
	edited.LongLived = false
	edited.Resources = []protocol.GrantResourceInput{{ServerID: input.Resources[0].ServerID, Actions: []protocol.Action{protocol.FilesList, protocol.FilesRead}}}
	if err := s.Update(ctx, owner, view.GrantID, detail.Grant.Version, edited); err != nil {
		t.Fatal(err)
	}
	select {
	case <-lease.Context().Done():
	default:
		t.Fatal("editing token permissions must interrupt existing work")
	}
	scope, err := s.AuthenticateToken(ctx, raw)
	if err != nil {
		t.Fatalf("edit invalidated the grant's own token: %v", err)
	}
	if err := scope.Check(ctx, access.Requirement{Action: protocol.FilesRead, ServerID: serverID}); err != nil {
		t.Fatalf("edited permission not applied: %v", err)
	}
	items, err := s.ListTokens(ctx, owner)
	if err != nil || len(items) != 1 || !items[0].Active || items[0].Name != edited.Name || items[0].ExpiresAt == nil || items[0].ExpiresAt.Sub(expires).Abs() > time.Second {
		t.Fatalf("token did not follow the edit: %+v %v", items, err)
	}
	edited.ExpiresAt = nil
	if err := s.Update(ctx, owner, view.GrantID, detail.Grant.Version+1, edited); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("automation edit without expiry accepted: %v", err)
	}
	edited.LongLived = true
	if err := s.Update(ctx, owner, view.GrantID, detail.Grant.Version+1, edited); err != nil {
		t.Fatal(err)
	}
	if updated, err := s.AuthenticateToken(ctx, raw); err != nil || !updated.ExpiresAt().IsZero() {
		t.Fatalf("failed to remove token expiry: %v", err)
	}
	edited.LongLived = false
	edited.ExpiresAt = &expires
	if err := s.Update(ctx, owner, view.GrantID, detail.Grant.Version+2, edited); err != nil {
		t.Fatal(err)
	}
	if updated, err := s.AuthenticateToken(ctx, raw); err != nil || updated.ExpiresAt().Sub(expires).Abs() > time.Second {
		t.Fatalf("failed to restore token expiry: %v", err)
	}
}

func TestAutomationTokenActivationWindow(t *testing.T) {
	s, ctx, owner, input, _ := grantActivityFixture(t)
	start := time.Now().UTC().Add(time.Hour)
	req := CreateTokenInput{Name: "scheduled", Authorization: &input, StartsAt: &start, ExpiresAt: &start}
	if _, _, err := s.CreateToken(ctx, owner, req); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("accepted empty validity window: %v", err)
	}
	req.ExpiresAt = new(start.Add(time.Hour))
	view, raw, err := s.CreateToken(ctx, owner, req)
	if err != nil || view.Active || !view.Scheduled || view.StartsAt == nil || !view.StartsAt.Equal(start) {
		t.Fatalf("unexpected activation metadata: %+v %v", view, err)
	}
	if _, err = s.AuthenticateToken(ctx, raw); !errors.Is(err, access.ErrUnauthenticated) {
		t.Fatalf("accepted token before activation: %v", err)
	}
	items, err := s.ListTokens(ctx, owner)
	if err != nil || len(items) != 1 || items[0].Active || !items[0].Scheduled {
		t.Fatalf("missing scheduled token: %+v %v", items, err)
	}
	if err = s.db.Model(&AutomationToken{}).Where("session_id = ?", view.SessionID).Update("starts_at", time.Now().UTC().Add(-time.Minute)).Error; err != nil {
		t.Fatal(err)
	}
	if _, err = s.AuthenticateToken(ctx, raw); err != nil {
		t.Fatalf("token did not activate: %v", err)
	}
}

func TestLongLivedAutomationToken(t *testing.T) {
	s, ctx, owner, input, _ := grantActivityFixture(t)
	req := CreateTokenInput{Name: "long-lived", Authorization: &input, LongLived: true}
	view, raw, err := s.CreateToken(ctx, owner, req)
	if err != nil || !view.Active || view.ExpiresAt != nil {
		t.Fatalf("unexpected token metadata: %+v %v", view, err)
	}
	items, err := s.ListTokens(ctx, owner)
	if err != nil || len(items) != 1 || !items[0].Active || items[0].ExpiresAt != nil {
		t.Fatalf("unexpected list entry: %+v %v", items, err)
	}
	detail, err := s.Detail(ctx, owner, view.GrantID)
	if err != nil || detail.Grant.ExpiresAt != nil {
		t.Fatalf("unexpected expiry on machine grant: %v", err)
	}
	scope, err := s.AuthenticateToken(ctx, raw)
	if err != nil || !scope.ExpiresAt().IsZero() {
		t.Fatalf("unexpected scope deadline: %v", err)
	}
	restored, err := s.Restore(ctx, scope.Actor())
	if err != nil {
		t.Fatal(err)
	}
	resource := access.Requirement{Action: protocol.FilesList, ServerID: input.Resources[0].ServerID.String()}
	lease, err := restored.OpenWork(ctx, access.Connection, resource)
	if err != nil {
		t.Fatal(err)
	}
	defer lease.Close(nil)
	if err := s.RevokeToken(ctx, owner, view.SessionID); err != nil {
		t.Fatal(err)
	}
	if lease.Context().Err() == nil {
		t.Fatal("revoking a long-lived token did not interrupt work")
	}
	if err := scope.Check(ctx, resource); !errors.Is(err, access.ErrRevoked) {
		t.Fatalf("revoked scope remained usable: %v", err)
	}
}

func TestTokenExpiryMustBeExplicitAndWithinGrant(t *testing.T) {
	s, ctx, owner, input, _ := grantActivityFixture(t)
	input.LongLived = false
	input.ExpiresAt = new(time.Now().Add(2 * time.Hour))
	g, err := s.Create(ctx, owner, input)
	if err != nil {
		t.Fatal(err)
	}
	for _, req := range []CreateTokenInput{
		{Name: "unspecified", Authorization: &input},
		{Name: "conflicting", Authorization: &input, LongLived: true, ExpiresAt: new(time.Now().Add(time.Hour))},
		{Name: "unbounded", GrantID: g.Grant.ID, LongLived: true},
		{Name: "too late", GrantID: g.Grant.ID, ExpiresAt: new(time.Now().Add(3 * time.Hour))},
	} {
		if _, _, err := s.CreateToken(ctx, owner, req); !errors.Is(err, ErrInvalidRequest) {
			t.Fatalf("%s: unexpected result %v", req.Name, err)
		}
	}
}
