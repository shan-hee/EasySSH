package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"
	"unicode/utf8"

	"github.com/easyssh/shared/aitooloutput"
	"github.com/google/uuid"
)

// Accepted commands outlive the MCP request, but remain tied to the grant,
// desktop shutdown, the executor timeout and explicit task cancellation.
func (s *DesktopMCPService) submit(ctx context.Context, sess *mcpSession, op *mcpOperation, origin *mcpOrigin) (string, error) {
	if op.script.ID != "" {
		current, err := s.scripts.GetById(op.script.ID)
		if err != nil || current.Version != op.script.Version {
			return "", errors.New("script changed while waiting for approval")
		}
		origin.title = op.script.Name
	}
	s.mu.Lock()
	if !s.authorizedLocked(sess) || ctx.Err() != nil {
		s.mu.Unlock()
		return "", errMCPAccess
	}
	jobID := uuid.NewString()
	jobCtx, cancel := mcpDeadline(context.Background(), sess.client)
	s.jobs[jobID] = mcpJob{clientID: sess.client.ID, cancel: cancel}
	s.wg.Add(1)
	s.mu.Unlock()

	origin.ready = make(chan string, 1)
	failed := make(chan error, 1)
	go func() {
		defer s.wg.Done()
		defer func() { cancel(); s.mu.Lock(); delete(s.jobs, jobID); s.mu.Unlock() }()
		runCtx := context.WithValue(jobCtx, mcpOriginKey{}, origin)
		result, err := s.servers.ExecuteCommandContext(runCtx, DesktopServerCommandInput{ServerID: op.serverID, Command: op.command, TimeoutMs: 120000})
		if result.TaskID == "" {
			failed <- err
			return
		}
		if op.script.ID != "" {
			_ = s.scripts.recordExecution(op.script.ID, op.script.Version)
		}
		if err != nil {
			desktopLogPrintf("MCP task %s finished with an executor or persistence error", result.TaskID)
		}
	}()
	select {
	case id := <-origin.ready:
		return s.taskResult(ctx, id, sess.client, desktopAIIntArg(op.args, "wait_seconds", 10))
	case err := <-failed:
		return "", err
	}
}

func (s *DesktopMCPService) taskResult(ctx context.Context, id string, client DesktopMCPClient, seconds int) (string, error) {
	deadline := time.Now().Add(time.Duration(seconds) * time.Second)
	var task DesktopTaskOverview
	for {
		var err error
		task, err = s.servers.tasks.getOverview(id)
		if err != nil || task.ClientID != client.ID {
			return "", errMCPAccess
		}
		if desktopTaskIsTerminal(task.Status) || !time.Now().Before(deadline) {
			break
		}
		select {
		case <-ctx.Done():
			return "", fmt.Errorf("stopped waiting for task %s; check get_task before retrying", id)
		case <-time.After(200 * time.Millisecond):
		}
	}
	if _, err := s.target(client, task.ServerID); err != nil {
		return "", err
	}
	results := []map[string]any{}
	done := desktopTaskIsTerminal(task.Status)
	if done {
		run, err := s.servers.tasks.getRun(id)
		if err != nil || run.ClientID != client.ID {
			return "", errMCPAccess
		}
		var result DesktopServerCommandResult
		if run.SourceType == "desktop_command" && run.ResultJSON != "" {
			if err = json.Unmarshal([]byte(run.ResultJSON), &result); err != nil {
				return "", err
			}
		}
		output := aitooloutput.Sanitize(result.Output)
		if len(output) > aitooloutput.StoredTextBytes {
			output = output[len(output)-aitooloutput.StoredTextBytes:]
			for len(output) > 0 && !utf8.RuneStart(output[0]) {
				output = output[1:]
			}
		}
		results = append(results, map[string]any{"server_id": task.ServerID, "status": task.Status, "exit_code": result.ExitCode, "output": output, "error": run.ErrorMessage, "duration_ms": result.DurationMs})
	}
	return mcpJSON(map[string]any{"task_id": id, "status": task.Status, "finished": done, "cancelable": task.Cancelable, "started_at": task.StartedAt, "finished_at": task.FinishedAt, "results": results})
}

func attachMCPTask(ctx context.Context, input *desktopTaskCreateInput) {
	if origin := mcpOriginFrom(ctx); origin != nil {
		input.ClientID = origin.client.ID
		input.ClientName = origin.client.Name
		input.TriggerType = "api"
		input.Retryable = false
		if origin.title != "" {
			input.Title = origin.title
		}
	}
}

func mcpTaskCreated(ctx context.Context, id string) {
	if origin := mcpOriginFrom(ctx); origin != nil {
		origin.taskID = id
		if origin.ready != nil {
			origin.ready <- id
		}
	}
}
