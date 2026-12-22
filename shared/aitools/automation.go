package aitools

// AutomationDefinitions replaces the chat-only command with task-based execution.
func AutomationDefinitions() []Definition {
	const maxWaitSeconds = 50
	str := func() any { return map[string]any{"type": "string", "minLength": 1} }
	wait := func(defaultSeconds int) any {
		return map[string]any{"type": "integer", "minimum": 0, "maximum": maxWaitSeconds, "default": defaultSeconds, "description": "Seconds to wait for the task to finish before returning its current state."}
	}
	object := func(properties map[string]any, required ...string) map[string]any {
		return map[string]any{"type": "object", "properties": properties, "required": required, "additionalProperties": false}
	}
	var result []Definition
	result = append(result, Definition{Name: "execute_command",
		Description: "Run a shell command as a durable task and wait up to wait_seconds (default 10) for its exit code and output; otherwise poll get_task. Output is combined stdout/stderr, last 48 KiB. Wrap commands that may hang in `timeout N`; pass multi-line scripts as a quoted heredoc (python3 - <<'EOF' ... EOF). Never automatically retry an uncertain execution.",
		Parameters:  object(map[string]any{"server_id": str(), "command": str(), "wait_seconds": wait(10)}, "server_id", "command")})
	result = append(result, Definition{Name: "list_scripts",
		Description: "List permitted scripts and their exact versions and parameter constraints. Continue with next_after_id while has_more is true.",
		Parameters:  object(map[string]any{"server_id": str(), "after_id": str(), "limit": map[string]any{"type": "integer", "minimum": 1, "maximum": 100}}, "server_id")})
	result = append(result, Definition{Name: "execute_script",
		Description: "Run a permitted script version as a durable task and wait up to wait_seconds (default 10) for its result; otherwise poll get_task.",
		Parameters:  object(map[string]any{"server_id": str(), "script_id": str(), "version": str(), "parameters": map[string]any{"type": "object", "additionalProperties": map[string]any{"type": "string"}}, "wait_seconds": wait(10)}, "server_id", "script_id", "version")})
	result = append(result, Definition{Name: "get_task",
		Description: "Read this credential's task status, exit codes and output. Set wait_seconds to wait for completion instead of polling repeatedly.",
		Parameters:  object(map[string]any{"task_id": str(), "wait_seconds": wait(0)}, "task_id")})
	result = append(result, Definition{Name: "cancel_task",
		Description: "Request cancellation of this credential's task by sending SIGTERM, then SIGKILL to the remote session. This requires SSH server signal support; query get_task to confirm the outcome. Effects already produced are not rolled back, and detached processes may keep running.",
		Parameters:  object(map[string]any{"task_id": str()}, "task_id")})
	return result
}
