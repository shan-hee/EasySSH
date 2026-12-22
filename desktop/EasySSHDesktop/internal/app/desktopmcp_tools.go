package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/easyssh/shared/aitools"
	"github.com/easyssh/shared/aiworkspace"
	"github.com/easyssh/shared/protocol"
	"github.com/easyssh/shared/scriptutil"
	"github.com/google/uuid"
	"github.com/santhosh-tekuri/jsonschema/v6"
)

type DesktopMCPTool struct {
	Name              string `json:"name"`
	Category          string `json:"category"`
	AccessLevel       string `json:"access_level"`
	RequiresApproval  bool   `json:"requires_approval_in_ask_mode"`
	AllowedInReadOnly bool   `json:"allowed_in_read_only"`
	Description       string `json:"description"`
}

type mcpSpec struct {
	DesktopMCPTool
	operation  string
	parameters map[string]any
	schema     *jsonschema.Schema
}

func mcpToolSpecs() ([]mcpSpec, error) {
	var definitions []aitools.Definition
	for _, d := range aitools.Definitions() {
		if d.Name != "execute_command" {
			definitions = append(definitions, d)
		}
	}
	definitions = append(definitions, aitools.AutomationDefinitions()...)
	specs := make([]mcpSpec, 0, len(definitions))
	for _, d := range definitions {
		spec := mcpSpec{DesktopMCPTool: DesktopMCPTool{Name: d.Name, Description: d.Description, AccessLevel: "read_only"}, parameters: d.Parameters}
		switch d.Name {
		case "list_servers", "get_server_info", "get_system_info":
			spec.Category = "servers"
		case "list_directory", "read_file":
			spec.Category = "files"
		case "create_directory", "write_file", "delete_file":
			spec.Category = "files"
			spec.AccessLevel = "write"
			spec.operation = map[string]string{"create_directory": "file_mkdir", "write_file": "file_write", "delete_file": "file_delete"}[d.Name]
			if d.Name == "write_file" {
				spec.Description = "Write UTF-8 text. Supply expected_sha256 from read_file to reject conflicting edits."
			}
		case "list_scripts":
			spec.Category = "execution"
		case "execute_command", "execute_script":

			spec.Category = "execution"
			spec.AccessLevel = "execute"
			spec.operation = strings.TrimPrefix(d.Name, "execute_")
			spec.Description += " Desktop execution timeout: 120 seconds."
		case "get_task":
			spec.Category = "tasks"
		case "cancel_task":
			spec.Category = "tasks"
			spec.AccessLevel = "execute"
			spec.operation = "task_cancel"
			spec.Description = "Request cancellation of this client's task. Check get_task for the actual outcome. Effects are not rolled back."
		default:
			continue
		}
		spec.AllowedInReadOnly = spec.AccessLevel == "read_only"
		spec.RequiresApproval = !spec.AllowedInReadOnly
		spec.parameters["additionalProperties"] = false
		compiler := jsonschema.NewCompiler()
		data, err := json.Marshal(spec.parameters)
		if err != nil {
			return nil, err
		}
		var doc any
		if err = json.Unmarshal(data, &doc); err != nil {
			return nil, err
		}
		uri := "urn:easyssh:tool:" + d.Name
		if err = compiler.AddResource(uri, doc); err != nil {
			return nil, err
		}
		spec.schema, err = compiler.Compile(uri)
		if err != nil {
			return nil, err
		}
		specs = append(specs, spec)
	}
	return specs, nil
}

func (s *DesktopMCPService) ListTools() ([]DesktopMCPTool, error) {
	specs, err := mcpToolSpecs()
	if err != nil {
		return nil, err
	}
	tools := make([]DesktopMCPTool, 0, len(specs))
	for _, spec := range specs {
		tools = append(tools, spec.DesktopMCPTool)
	}
	return tools, nil
}

type mcpOperation struct {
	spec     mcpSpec
	args     map[string]any
	serverID string
	server   protocol.Server
	revision int64
	file     *aiworkspace.FileArtifact
	script   DesktopScript
	params   map[string]string
	task     DesktopTaskOverview
	command  string
}

func (op *mcpOperation) arg(key string) string { return desktopAIStringArg(op.args, key) }
func (op *mcpOperation) summary() string {
	switch op.spec.operation {
	case "script":
		return op.script.Name
	case "task_cancel":
		return op.task.Title
	}
	return aitools.SummarizeTask(op.spec.Name, op.args)
}

func (op *mcpOperation) payload() map[string]any {
	switch op.spec.operation {
	case "command":
		return map[string]any{"command": op.command, "timeout_seconds": 120}
	case "script":
		return map[string]any{"script_id": op.script.ID, "script_name": op.script.Name, "script_version": op.script.Version, "script_content": op.script.Content, "script_params": op.params}
	case "task_cancel":
		return map[string]any{"task_id": op.task.ID, "task_title": op.task.Title}
	case "file_write":
		return map[string]any{"path": op.file.Path, "content": op.file.Content, "previous_content": op.file.Before, "overwrite": op.file.Existed, "bytes": len(op.file.Content)}
	default:
		return map[string]any{"path": op.arg("path"), "recursive": true}
	}
}

type mcpOriginKey struct{}
type mcpOrigin struct {
	client   DesktopMCPClient
	serverID string
	revision int64
	taskID   string
	ready    chan string
	title    string
}

func mcpOriginFrom(ctx context.Context) *mcpOrigin {
	origin, _ := ctx.Value(mcpOriginKey{}).(*mcpOrigin)
	return origin
}

// Check the specific connection snapshot the executor will use, including
// changes made by device sync while approval or task creation was pending.
func checkMCPServer(ctx context.Context, server DesktopServer) error {
	origin := mcpOriginFrom(ctx)
	if origin == nil {
		return nil
	}
	id, err := uuid.Parse(server.ID)
	if err != nil || origin.serverID != server.ID || origin.revision != server.connectionRevision || !origin.client.Scope.allows(protocol.Server{ID: id, GroupID: &server.GroupID, Tags: &server.Tags}) {
		return errMCPAccess
	}
	return ctx.Err()
}

func (s *DesktopMCPService) target(client DesktopMCPClient, id string) (protocol.Server, error) {
	if uuid.Validate(id) != nil {
		return protocol.Server{}, errMCPAccess
	}
	server, err := s.servers.GetById(id)
	if err != nil || server.ConnectionRevision == nil || !client.Scope.allows(server) {
		return protocol.Server{}, errMCPAccess
	}
	return server, nil
}

func (s *DesktopMCPService) call(ctx context.Context, sess *mcpSession, spec mcpSpec, raw json.RawMessage) (output string, err error) {
	if err = s.checkSession(sess); err != nil {
		return "", err
	}
	if !spec.AllowedInReadOnly && sess.client.PermissionMode == "read_only" {
		return "", errMCPAccess
	}
	if len(raw) > 1<<20 {
		return "", errors.New("arguments exceed 1 MiB")
	}
	if len(raw) == 0 {
		raw = json.RawMessage("{}")
	}
	op := &mcpOperation{spec: spec}
	if json.Unmarshal(raw, &op.args) != nil || op.args == nil {
		return "", errors.New("invalid tool arguments")
	}
	if err = spec.schema.Validate(op.args); err != nil {
		return "", fmt.Errorf("invalid arguments: %w", err)
	}
	start := time.Now()
	origin := &mcpOrigin{client: sess.client}
	ctx = context.WithValue(ctx, mcpOriginKey{}, origin)
	defer func() {
		// Command and SFTP tasks project their own final outcome transactionally.
		if origin.taskID == "" {
			if e := s.recordCall(sess, op, start, err); e != nil && err == nil {
				err = errors.New("activity could not be saved; do not repeat the operation automatically")
			}
		}
	}()
	if spec.Name == "list_servers" {
		servers, e := s.serversList()
		if e != nil {
			return "", e
		}
		list := []map[string]any{}
		for _, server := range servers {
			if sess.client.Scope.allows(server) {
				list = append(list, map[string]any{"id": server.ID, "name": server.Name, "host": server.Host, "port": server.Port, "username": server.Username, "connected": server.Connected, "group": server.Group, "tags": server.Tags, "os": server.OS})
			}
		}
		return mcpJSON(list)
	}
	id := op.arg("server_id")
	if spec.Category == "tasks" {
		op.task, err = s.servers.tasks.getOverview(op.arg("task_id"))
		if err != nil || op.task.ClientID != sess.client.ID {
			return "", errMCPAccess
		}
		id = op.task.ServerID
	}
	op.server, err = s.target(sess.client, id)
	if err != nil {
		return "", err
	}
	op.serverID = id
	op.revision = *op.server.ConnectionRevision
	origin.serverID = id
	origin.revision = op.revision
	if spec.AccessLevel == "write" {
		path, e := desktopSFTPMutationPath(op.arg("path"))
		if e != nil {
			return "", e
		}
		if spec.Name == "delete_file" {
			paths, e := normalizeDesktopSFTPDeletePaths([]string{op.arg("path")})
			if e != nil {
				return "", e
			}
			path = paths[0]
		}
		op.args["path"] = path
	}
	switch spec.Name {
	case "get_server_info":
		return mcpJSON(desktopToolServerInfo(op.server))
	case "list_scripts":
		return s.listScripts(ctx, op)
	case "get_task":
		return s.taskResult(ctx, op.task.ID, sess.client, desktopAIIntArg(op.args, "wait_seconds", 0))
	case "execute_command":
		op.command = op.arg("command")
		if op.command == "" || strings.ContainsRune(op.command, 0) {
			return "", errors.New("invalid command")
		}
	case "execute_script":
		op.script, err = s.scripts.GetById(op.arg("script_id"))
		if err != nil || op.script.Version != op.arg("version") {
			return "", errors.New("script unavailable or version changed")
		}
		op.params = map[string]string{}
		if params, ok := op.args["parameters"].(map[string]any); ok {
			for k, v := range params {
				op.params[k] = v.(string)
			}
		}
		op.command, err = scriptutil.Command(op.script.Language, op.script.Content, op.params)
		if err != nil {
			return "", err
		}
	case "write_file":
		prep, finish := context.WithTimeout(ctx, time.Minute)
		op.file, err = s.tools.prepareDesktopWrite(prep, op.args)
		finish()
		if err != nil {
			return "", err
		}
		ctx = aiworkspace.WithFile(ctx, op.file)
	}
	if err = s.approve(ctx, sess, op); err != nil {
		return "", err
	}
	if err = ctx.Err(); err != nil {
		return "", err
	}
	if err = s.checkSession(sess); err != nil {
		return "", err
	}
	latest, e := s.target(sess.client, id)
	if e != nil || *latest.ConnectionRevision != op.revision {
		return "", errors.New("connection changed or access revoked")
	}
	switch spec.Name {
	case "cancel_task":
		if _, err = s.servers.tasks.Cancel(op.task.ID); err != nil {
			return "", err
		}
		return s.taskResult(ctx, op.task.ID, sess.client, 0)
	case "delete_file":
		ctx, stop := context.WithTimeout(ctx, time.Minute)
		defer stop()
		result, e := s.tools.sftpService.deleteBatchContext(ctx, DesktopSFTPBatchDeleteInput{ServerID: id, Paths: []string{op.arg("path")}}, true)
		if e != nil {
			return "", e
		}
		if len(result.Failed) > 0 {
			message, _ := mcpJSON(result.Failed)
			return "", errors.New(message)
		}
		return mcpJSON(result)
	case "execute_command", "execute_script":
		return s.submit(ctx, sess, op, origin)
	default:
		ctx, stop := context.WithTimeout(ctx, time.Minute)
		defer stop()
		result, e := s.tools.executeDesktopAITool(ctx, spec.Name, op.args)
		if e != nil {
			return "", e
		}
		if result.IsError || result.Unknown || result.Cancelled {
			return "", errors.New(result.Content)
		}
		return result.Content, nil
	}
}

func mcpJSON(v any) (string, error) { b, err := json.Marshal(v); return string(b), err }

func (s *DesktopMCPService) listScripts(ctx context.Context, op *mcpOperation) (string, error) {
	limit := desktopAIIntArg(op.args, "limit", 100)
	rows, err := s.db.QueryContext(ctx, `SELECT id,name,description,language,content FROM desktop_scripts WHERE id>? ORDER BY id LIMIT ?`, op.arg("after_id"), limit+1)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	items := []map[string]any{}
	last := ""
	more := false
	for rows.Next() {
		if len(items) == limit {
			more = true
			break
		}
		var name, desc, lang, body string
		if err = rows.Scan(&last, &name, &desc, &lang, &body); err != nil {
			return "", err
		}
		items = append(items, map[string]any{"id": last, "name": name, "description": desc, "language": lang, "version": scriptutil.Version(lang, body)})
	}
	if err = rows.Err(); err != nil {
		return "", err
	}
	out := map[string]any{"scripts": items, "has_more": more}
	if more {
		out["next_after_id"] = last
	}
	return mcpJSON(out)
}

func (s *DesktopMCPService) recordCall(sess *mcpSession, op *mcpOperation, start time.Time, callErr error) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	id := uuid.NewString()
	ts := start.UTC().Format(time.RFC3339Nano)
	item := DesktopActivityLogItem{ID: id, ClientID: sess.client.ID, Actor: desktopLocalActor(), Source: "mcp:" + sess.client.Name, SourceTable: "desktop_mcp_calls", SourceID: id, WorkID: id, Attempt: 1, WorkStartedAt: ts, StartedAt: ts, CreatedAt: ts, FinishedAt: desktopTaskNow(), DurationMs: time.Since(start).Milliseconds(), Action: op.spec.Name, ServerID: op.serverID, ServerName: op.server.Name, Status: DesktopActivityLogSuccess, TotalCount: 1, SuccessCount: 1, Resource: op.summary()}
	if callErr != nil {
		item.Status = DesktopActivityLogFailure
		item.SuccessCount = 0
		item.FailureCount = 1
		item.ErrorMessage = callErr.Error()
	}
	if err = upsertDesktopActivity(tx, item); err != nil {
		return err
	}
	return tx.Commit()
}
