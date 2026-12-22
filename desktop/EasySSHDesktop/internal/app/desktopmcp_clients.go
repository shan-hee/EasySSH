package app

import (
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"
	"unicode"

	"github.com/easyssh/shared/protocol"
	"github.com/google/uuid"
)

type DesktopMCPScope struct {
	Type      string   `json:"type"`
	ServerIDs []string `json:"server_ids,omitempty"`
	GroupIDs  []string `json:"group_ids,omitempty"`
	Tags      []string `json:"tags,omitempty"`
}

type DesktopMCPClientInput struct {
	Name           string          `json:"name"`
	ClientApp      string          `json:"client_app,omitempty"`
	PermissionMode string          `json:"permission_mode"`
	Scope          DesktopMCPScope `json:"scope"`
	ExpiresAt      string          `json:"expires_at,omitempty"`
}

type DesktopMCPClient struct {
	DesktopMCPClientInput
	ID                  string `json:"id"`
	Enabled             bool   `json:"enabled"`
	Revoked             bool   `json:"revoked"`
	RevokedAt           string `json:"revoked_at,omitempty"`
	ResolvedServerCount int    `json:"resolved_server_count"`
	ConnectionStatus    string `json:"connection_status"`
	ActiveSessions      int    `json:"active_sessions"`
	LastUsedAt          string `json:"last_used_at,omitempty"`
	CreatedAt           string `json:"created_at"`
	UpdatedAt           string `json:"updated_at"`
	CredentialPrefix    string `json:"credential_prefix,omitempty"`
}

type DesktopMCPClientCreated struct {
	Client     DesktopMCPClient `json:"client"`
	Credential string           `json:"credential"`
}

type DesktopMCPCredential struct {
	ClientID   string `json:"client_id"`
	Credential string `json:"credential"`
	RotatedAt  string `json:"rotated_at,omitempty"`
}

var mcpApps = []string{"codex", "claude-code", "cursor", "vscode", "generic"}
var errMCPAccess = errors.New("MCP authorization unavailable or expired")

func (input *DesktopMCPClientInput) validate() error {
	input.Name = strings.TrimSpace(input.Name)
	if input.Name == "" || len([]rune(input.Name)) > 80 || strings.IndexFunc(input.Name, unicode.IsControl) >= 0 {
		return errors.New("invalid client name")
	}
	if input.ClientApp != "" && !slices.Contains(mcpApps, input.ClientApp) {
		return errors.New("invalid client app")
	}
	if input.PermissionMode == "" {
		input.PermissionMode = "ask"
	}
	switch input.PermissionMode {
	case "ask", "full_control", "read_only":
	default:
		return errors.New("invalid permission mode")
	}
	if input.ExpiresAt != "" {
		t, err := time.Parse(time.RFC3339Nano, input.ExpiresAt)
		if err != nil || !t.After(time.Now()) {
			return errors.New("expiration must be in the future")
		}
		input.ExpiresAt = t.UTC().Format(time.RFC3339Nano)
	}
	scope := &input.Scope
	switch scope.Type {
	case "all":
		*scope = DesktopMCPScope{Type: "all"}
	case "servers":
		scope.GroupIDs = nil
		scope.Tags = nil
		if len(scope.ServerIDs) == 0 {
			return errors.New("select at least one server")
		}
	case "groups_and_tags":
		scope.ServerIDs = nil
		if len(scope.GroupIDs)+len(scope.Tags) == 0 {
			return errors.New("select a group or tag")
		}
	default:
		return errors.New("invalid server scope")
	}
	for _, ids := range [][]string{scope.ServerIDs, scope.GroupIDs} {
		for _, id := range ids {
			if _, err := uuid.Parse(id); err != nil {
				return errors.New("invalid resource ID")
			}
		}
	}
	for _, tag := range scope.Tags {
		if strings.TrimSpace(tag) == "" {
			return errors.New("invalid tag")
		}
	}
	return nil
}

func (scope DesktopMCPScope) allows(server protocol.Server) bool {
	switch scope.Type {
	case "all":
		return true
	case "servers":
		return slices.Contains(scope.ServerIDs, server.ID.String())
	case "groups_and_tags":
		if server.GroupID != nil && *server.GroupID != "" && slices.Contains(scope.GroupIDs, *server.GroupID) {
			return true
		}
		if server.Tags != nil {
			for _, tag := range *server.Tags {
				if slices.Contains(scope.Tags, tag) {
					return true
				}
			}
		}
	}
	return false
}

func (s *DesktopMCPService) serversList() ([]protocol.Server, error) {
	var result []protocol.Server
	for page := 1; ; page++ {
		list, err := s.servers.List(protocol.ServerListRequest{Page: page, Limit: 100})
		if err != nil {
			return nil, err
		}
		result = append(result, list.Data...)
		if page >= list.TotalPages {
			return result, nil
		}
	}
}

func (c DesktopMCPClient) state() string {
	if c.RevokedAt != "" {
		return "revoked"
	}
	if !c.Enabled {
		return "disabled"
	}
	if c.ExpiresAt != "" {
		t, err := time.Parse(time.RFC3339Nano, c.ExpiresAt)
		if err != nil || !time.Now().Before(t) {
			return "expired"
		}
	}
	if c.ActiveSessions > 0 {
		return "connected"
	}
	return "idle"
}

const mcpClientSQL = `SELECT id,name,client_app,permission_mode,scope_json,enabled,expires_at,revoked_at,last_used_at,created_at,updated_at,credential_prefix,credential FROM desktop_mcp_clients`

func scanMCPClient(row interface{ Scan(...any) error }) (DesktopMCPClient, string, error) {
	var c DesktopMCPClient
	var raw, encrypted string
	err := row.Scan(&c.ID, &c.Name, &c.ClientApp, &c.PermissionMode, &raw, &c.Enabled, &c.ExpiresAt, &c.RevokedAt, &c.LastUsedAt, &c.CreatedAt, &c.UpdatedAt, &c.CredentialPrefix, &encrypted)
	if err == nil {
		err = json.Unmarshal([]byte(raw), &c.Scope)
	}
	c.Revoked = c.RevokedAt != ""
	c.ConnectionStatus = c.state()
	return c, encrypted, err
}

func (s *DesktopMCPService) client(id string) (DesktopMCPClient, string, error) {
	return scanMCPClient(s.db.QueryRow(mcpClientSQL+" WHERE id=?", id))
}

func (s *DesktopMCPService) ListClients() ([]DesktopMCPClient, error) {
	servers, err := s.serversList()
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(mcpClientSQL + " ORDER BY created_at DESC")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	clients := []DesktopMCPClient{}
	for rows.Next() {
		c, _, err := scanMCPClient(rows)
		if err != nil {
			return nil, err
		}
		for _, sess := range s.sessions {
			if sess.client.ID == c.ID {
				c.ActiveSessions++
			}
		}
		for _, server := range servers {
			if c.Scope.allows(server) {
				c.ResolvedServerCount++
			}
		}
		c.ConnectionStatus = c.state()
		clients = append(clients, c)
	}
	return clients, rows.Err()
}

func newMCPCredential(id string) (string, string, error) {
	b := make([]byte, 32)
	rand.Read(b)
	token := id + "." + base64.RawURLEncoding.EncodeToString(b)
	sealed, err := encryptDesktopCredential(token, "desktop_mcp_clients", id, "credential")
	return token, sealed, err
}

func (s *DesktopMCPService) CreateClient(input DesktopMCPClientInput) (DesktopMCPClientCreated, error) {
	var result DesktopMCPClientCreated
	if err := input.validate(); err != nil {
		return result, err
	}
	id := uuid.NewString()
	token, encrypted, err := newMCPCredential(id)
	if err != nil {
		return result, err
	}
	raw, _ := json.Marshal(input.Scope)
	now := desktopTaskNow()
	_, err = s.db.Exec(`INSERT INTO desktop_mcp_clients(id,name,client_app,permission_mode,scope_json,credential,credential_prefix,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)`, id, input.Name, input.ClientApp, input.PermissionMode, string(raw), encrypted, token[37:45], input.ExpiresAt, now, now)
	if err != nil {
		return result, err
	}
	result.Client, _, err = s.client(id)
	result.Credential = token
	s.changed()
	return result, err
}

// A mutation and session invalidation share the authentication lock. A connection
// that started its handshake before rotation cannot register after rotation.
func (s *DesktopMCPService) mutateClient(id, query string, args ...any) (DesktopMCPClient, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	result, err := s.db.Exec(query, append(args, id)...)
	if err != nil {
		return DesktopMCPClient{}, err
	}
	if n, err := result.RowsAffected(); err != nil || n != 1 {
		return DesktopMCPClient{}, errMCPAccess
	}
	s.invalidateLocked(id)
	s.changed()
	s.emit("integrations-changed", nil)
	c, _, err := s.client(id)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return c, err
}

func (s *DesktopMCPService) UpdateClient(id string, input DesktopMCPClientInput) (DesktopMCPClient, error) {
	if err := input.validate(); err != nil {
		return DesktopMCPClient{}, err
	}
	raw, _ := json.Marshal(input.Scope)
	return s.mutateClient(id, `UPDATE desktop_mcp_clients SET name=?,client_app=?,permission_mode=?,scope_json=?,expires_at=?,updated_at=? WHERE revoked_at='' AND id=?`, input.Name, input.ClientApp, input.PermissionMode, string(raw), input.ExpiresAt, desktopTaskNow())
}

func (s *DesktopMCPService) SetClientEnabled(id string, enabled bool) (DesktopMCPClient, error) {
	return s.mutateClient(id, `UPDATE desktop_mcp_clients SET enabled=?,updated_at=? WHERE revoked_at='' AND id=?`, enabled, desktopTaskNow())
}

func (s *DesktopMCPService) RevokeClient(id string) (DesktopMCPClient, error) {
	now := desktopTaskNow()
	return s.mutateClient(id, `UPDATE desktop_mcp_clients SET enabled=0,credential='',credential_prefix='',revoked_at=?,updated_at=? WHERE revoked_at='' AND id=?`, now, now)
}

func (s *DesktopMCPService) DeleteClient(id string) error {
	_, err := s.mutateClient(id, "DELETE FROM desktop_mcp_clients WHERE id=?")
	return err
}

func (s *DesktopMCPService) RevealClientCredential(id string) (DesktopMCPCredential, error) {
	c, encrypted, err := s.client(id)
	if err != nil || c.Revoked || encrypted == "" {
		return DesktopMCPCredential{}, errMCPAccess
	}
	token, err := decryptDesktopCredential(encrypted, "desktop_mcp_clients", id, "credential")
	return DesktopMCPCredential{ClientID: id, Credential: token}, err
}

func (s *DesktopMCPService) RegenerateClientCredential(id string) (DesktopMCPCredential, error) {
	if len(id) != 36 || uuid.Validate(id) != nil {
		return DesktopMCPCredential{}, errMCPAccess
	}
	token, encrypted, err := newMCPCredential(id)
	if err != nil {
		return DesktopMCPCredential{}, err
	}
	now := desktopTaskNow()
	_, err = s.mutateClient(id, `UPDATE desktop_mcp_clients SET credential=?,credential_prefix=?,updated_at=? WHERE revoked_at='' AND id=?`, encrypted, token[37:45], now)
	if err != nil {
		return DesktopMCPCredential{}, err
	}
	return DesktopMCPCredential{ClientID: id, Credential: token, RotatedAt: now}, nil
}
