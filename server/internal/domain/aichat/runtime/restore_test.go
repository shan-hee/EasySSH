package runtime

import (
	"strings"
	"testing"

	"github.com/easyssh/server/internal/domain/aichat/provider"
	"github.com/easyssh/server/internal/domain/aichat/registry"
)

func TestRestoreOnlyReconcilesInterruptedTasksOnce(t *testing.T) {
	snapshot := SessionSnapshot{
		Status: SessionStatusRunning,
		Messages: []provider.Message{
			{Role: "user", Content: "preserve me"},
			{Role: "tool", ToolCallID: "running", Content: "stale"},
			{Role: "tool", ToolCallID: "done", Content: "observed"},
		},
		Tasks: []PersistedTask{
			{ToolCall: registry.ToolCall{ID: "running"}, View: TaskView{Status: TaskStatusRunning, Result: "partial"}},
			{ToolCall: registry.ToolCall{ID: "waiting"}, View: TaskView{Status: TaskStatusWaitingConfirm}},
			{ToolCall: registry.ToolCall{ID: "done"}, View: TaskView{Status: TaskStatusSucceeded, Result: "observed"}},
		},
	}
	if !normalizeRestoredSnapshot(&snapshot) || normalizeRestoredSnapshot(&snapshot) {
		t.Fatal("recovery was ignored or applied twice")
	}
	if snapshot.Status != SessionStatusIdle || len(snapshot.Messages) != 4 || snapshot.Messages[0].Content != "preserve me" ||
		!strings.Contains(snapshot.Messages[1].Content, "partial") || snapshot.Messages[2].Content != "observed" ||
		snapshot.Messages[3].ToolCallID != "waiting" {
		t.Fatalf("lost or duplicate receipts: %+v", snapshot.Messages)
	}
	if snapshot.Tasks[0].View.Status != TaskStatusUnknown || snapshot.Tasks[1].View.Status != TaskStatusCancelled || snapshot.Tasks[2].View.Status != TaskStatusSucceeded {
		t.Fatalf("incorrect task states: %+v", snapshot.Tasks)
	}
}
