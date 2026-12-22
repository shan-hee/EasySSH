package app

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/easyssh/easyssh-desktop/internal/storage/schema"
	"github.com/easyssh/shared/protocol"
	"github.com/google/uuid"
)

func TestDesktopMCPToolPolicy(t *testing.T) {
	specs, err := mcpToolSpecs()
	if err != nil {
		t.Fatal(err)
	}
	read := map[string]bool{"list_servers": true, "get_server_info": true, "get_system_info": true, "list_directory": true, "read_file": true, "list_scripts": true, "get_task": true}
	seen := map[string]bool{}
	for _, spec := range specs {
		if seen[spec.Name] || spec.AllowedInReadOnly != read[spec.Name] || spec.RequiresApproval == read[spec.Name] {
			t.Fatalf("unexpected policy for %s", spec.Name)
		}
		seen[spec.Name] = true
		if spec.schema.Validate(map[string]any{"server_id": "id", "grant_id": "forged"}) == nil {
			t.Errorf("accepted unexpected property for %s", spec.Name)
		}
		if spec.Name == "execute_command" {
			args := map[string]any{"server_id": "id", "command": "uptime", "wait_seconds": float64(0)}
			if err := spec.schema.Validate(args); err != nil {
				t.Fatal(err)
			}
			args["wait_seconds"] = float64(51)
			if spec.schema.Validate(args) == nil {
				t.Error("accepted a wait beyond the limit")
			}
		}
	}
	if len(seen) != 13 {
		t.Fatalf("unexpected tool set: %v", seen)
	}
}

func TestDesktopMCPScopeAndRevision(t *testing.T) {
	group := uuid.NewString()
	server := DesktopServer{ID: uuid.NewString(), GroupID: group, Tags: []string{"dev"}, connectionRevision: 2}
	origin := &mcpOrigin{serverID: server.ID, revision: 2}
	origin.client.Scope = DesktopMCPScope{Type: "groups_and_tags", GroupIDs: []string{group}, Tags: []string{"prod"}}
	ctx := context.WithValue(context.Background(), mcpOriginKey{}, origin)
	if err := checkMCPServer(ctx, server); err != nil {
		t.Fatal(err)
	}
	server.GroupID = ""
	server.Group = group
	if checkMCPServer(ctx, server) == nil {
		t.Fatal("a display name must not grant access")
	}
	server.Tags = []string{"prod"}
	if err := checkMCPServer(ctx, server); err != nil {
		t.Fatal(err)
	}
	server.connectionRevision++
	if checkMCPServer(ctx, server) == nil {
		t.Fatal("reused approval after connection edit")
	}
}

func TestDesktopMCPConfigMerge(t *testing.T) {
	for app, raw := range map[string]string{
		"codex":       "# keep\n[mcp_servers.easyssh]\nurl = 'https://example.org/mcp'\n",
		"claude-code": `{"mcpServers":{"easyssh":{"url":"https://example.org/mcp"}},"projects":{}}`,
		"vscode":      "{\n // keep\n \"servers\": {\"cloud\":{},},\n}",
		"cursor":      `{"other":12345678901234567890}`,
	} {
		t.Run(app, func(t *testing.T) {
			p := DesktopMCPPreview{App: app, Executable: `C:\App Dir\EasySSH.exe`, Env: map[string]string{}}
			data := []byte(raw)
			for _, token := range []string{"first-test-value", "next-test-value"} {
				p.Env[mcpTokenEnv] = token
				p.Snippet = mcpSnippet(app, p.Executable, token)
				var err error
				data, err = mergeMCPConfig(p, data)
				if err != nil {
					t.Fatal(err)
				}
				if !strings.Contains(string(data), token) || strings.Count(string(data), mcpEntry) != 1 {
					t.Fatal("unexpected managed entry")
				}
			}
			if strings.Contains(string(data), "first-test-value") || strings.Contains(raw, "keep") && !strings.Contains(string(data), "keep") {
				t.Fatal("lost comment or retained old credential")
			}
			if _, err := mergeMCPConfig(p, []byte("{bad")); err == nil {
				t.Fatal("replaced malformed configuration")
			}
		})
	}
}

func TestDesktopMCPApprovalsBoundToSessionAndTarget(t *testing.T) {
	s := newDesktopMCPService(nil, nil, nil, nil, nil)
	sess := &mcpSession{id: "session", client: DesktopMCPClient{ID: "client", Enabled: true, DesktopMCPClientInput: DesktopMCPClientInput{PermissionMode: "ask"}}, grants: map[mcpGrant]bool{}}
	s.sessions[sess.id] = sess
	op := &mcpOperation{spec: mcpSpec{DesktopMCPTool: DesktopMCPTool{Name: "execute_command"}, operation: "command"}, serverID: "one", server: protocol.Server{Name: "example"}}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	result := make(chan error, 1)
	go func() { result <- s.approve(ctx, sess, op) }()
	var pending []DesktopMCPApproval
	for len(pending) == 0 && ctx.Err() == nil {
		pending = s.ListPendingApprovals()
		time.Sleep(time.Millisecond)
	}
	if len(pending) != 1 {
		t.Fatal("no pending approval")
	}
	decision := DesktopMCPDecision{RequestID: pending[0].ID, Decision: "allow_session"}
	if _, err := s.RespondApproval(decision); err != nil {
		t.Fatal(err)
	}
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	if _, err := s.RespondApproval(decision); err == nil {
		t.Fatal("replayed approval")
	}
	if err := s.approve(ctx, sess, op); err != nil {
		t.Fatal(err)
	}
	op.serverID = "two"
	second, stop := context.WithTimeout(ctx, 30*time.Millisecond)
	defer stop()
	if s.approve(second, sess, op) == nil {
		t.Fatal("session grant leaked across servers")
	}
	if len(s.ListPendingApprovals()) != 0 {
		t.Fatal("canceled request retained")
	}
}

func TestDesktopMCPTaskAndActivityOrigin(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if err = schema.Initialize(context.Background(), db, "sqlite"); err != nil {
		t.Fatal(err)
	}
	tasks := NewDesktopTaskService(nil)
	tasks.db = db
	id := uuid.NewString()
	_, err = tasks.create(desktopTaskCreateInput{ID: id, Actor: desktopLocalActor(), TaskType: "command_execute", Title: "example", TriggerType: "api", ClientID: "one", ClientName: "client", SourceType: "desktop_command", SourceID: id, TotalCount: 1})
	if err != nil {
		t.Fatal(err)
	}
	run, err := tasks.getOverview(id)
	if err != nil {
		t.Fatal(err)
	}
	if run.ClientID != "one" || run.Channel != "mcp" {
		t.Fatal("missing task origin")
	}
	for _, other := range []string{"one", "two"} {
		where, args := buildDesktopTaskWhere(DesktopTaskListInput{Channel: "mcp", ClientID: other})
		var count int
		if err = db.QueryRow("SELECT COUNT(*) FROM desktop_task_runs WHERE "+where, args...).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if (count == 1) != (other == "one") {
			t.Fatal("incorrect task scope")
		}
	}
	item, err := scanDesktopActivity(db.QueryRow(desktopActivitySummarySQL+" WHERE source_id=?", id))
	if err != nil || item.ClientID != "one" || item.Source != "mcp:client" {
		t.Fatalf("activity origin: %v %s", err, item.Source)
	}
	b, err := json.Marshal(run)
	if err != nil || !strings.Contains(string(b), `"client_name":"client"`) {
		t.Fatal("client attribution missing from response")
	}
}
