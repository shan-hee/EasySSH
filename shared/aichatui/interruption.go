package aichatui

// StatusAfterInterruption preserves observed outcomes. A running task may
// already have changed its target; it is unknown, not canceled or retryable.
// Queued and unconfirmed tasks have not started.
func StatusAfterInterruption(status TaskStatus) TaskStatus {
	switch status {
	case TaskStatusRunning:
		return TaskStatusUnknown
	case TaskStatusQueued, TaskStatusWaitingConfirm:
		return TaskStatusCancelled
	default:
		return status
	}
}

// LastTurnAssistant locates the assistant message that can carry a stop marker.
// The host chooses whether to append a placeholder if this turn has no reply.
// A role accessor avoids allocating a second copy of desktop message history.
func LastTurnAssistant[T any](messages []T, role func(*T) string) int {
	for i := len(messages) - 1; i >= 0; i-- {
		switch role(&messages[i]) {
		case "user":
			return -1
		case "assistant":
			return i
		}
	}
	return -1
}
