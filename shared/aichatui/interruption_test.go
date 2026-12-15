package aichatui

import (
	"testing"
)

func TestInterruptionPreservesObservedOutcomes(t *testing.T) {
	for old, want := range map[TaskStatus]TaskStatus{
		TaskStatusQueued: TaskStatusCancelled, TaskStatusWaitingConfirm: TaskStatusCancelled,
		TaskStatusRunning: TaskStatusUnknown, TaskStatusFailed: TaskStatusFailed,
		TaskStatusUnknown: TaskStatusUnknown, TaskStatusSucceeded: TaskStatusSucceeded,
		TaskStatusCancelled: TaskStatusCancelled, "future": "future",
	} {
		got := StatusAfterInterruption(old)
		if got != want || StatusAfterInterruption(got) != got {
			t.Errorf("%s: got %s, want %s", old, got, want)
		}
	}
}

func TestStopMarkerCannotCrossUserTurn(t *testing.T) {
	role := func(s *string) string { return *s }
	for _, tt := range []struct {
		roles []string
		want  int
	}{
		{nil, -1}, {[]string{"assistant", "user", "tool"}, -1}, {[]string{"user", "assistant", "tool"}, 1},
		{[]string{"user", "assistant", "tool", "assistant"}, 3},
	} {
		if got := LastTurnAssistant(tt.roles, role); got != tt.want {
			t.Errorf("%v: got %d, want %d", tt.roles, got, tt.want)
		}
	}
}
