package ws

import (
	"context"
	"errors"
	"io"
	"testing"

	"github.com/easyssh/server/internal/domain/operationrecord"
)

func TestTerminalActivityTransitions(t *testing.T) {
	for _, tt := range []struct {
		name                     string
		accept, cancel, failSave bool
		want                     operationrecord.Status
	}{
		{"established", true, false, false, operationrecord.StatusSuccess},
		{"canceled", false, true, false, operationrecord.StatusCanceled},
		{"failed", false, false, false, operationrecord.StatusFailure},
		{"running write rejected", true, false, true, operationrecord.StatusFailure},
	} {
		t.Run(tt.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			var writes []terminalOperationRecord
			a := terminalActivity{
				record: terminalOperationRecord{Status: operationrecord.StatusPending},
				persist: func(input terminalOperationRecord) error {
					if input.Status == operationrecord.StatusRunning && tt.failSave {
						return io.ErrShortWrite
					}
					writes = append(writes, input)
					return nil
				},
			}
			if err := a.observe(); err != nil {
				t.Fatal(err)
			}
			a.identify("", "example.invalid")
			if tt.accept {
				err := a.establish()
				if (err != nil) != tt.failSave {
					t.Fatalf("establish: %v", err)
				}
			}
			if tt.cancel {
				cancel()
			}
			a.finish(ctx)
			count := len(writes)
			a.setError("late", "timeout")
			a.finish(ctx)
			if err := a.establish(); !errors.Is(err, context.Canceled) {
				t.Fatalf("late establishment: %v", err)
			}
			if err := a.observe(); err != nil {
				t.Fatal(err)
			}
			last := writes[len(writes)-1]
			if len(writes) != count || last.Status != tt.want || last.ServerName != "example.invalid" || last.FinishedAt == nil || last.ErrorMessage != "" || (last.EstablishedAt != nil) != (tt.want == operationrecord.StatusSuccess) {
				t.Fatalf("unexpected final state: %+v", writes)
			}
		})
	}
}

func TestTerminalRejectsFramesAfterClose(t *testing.T) {
	tc := &terminalConnection{closed: true} // nil socket must never be used
	tc.writeClosed()
	if !errors.Is(tc.writeBinary([]byte{1}), io.ErrClosedPipe) || !errors.Is(tc.writeJSON(nil), io.ErrClosedPipe) {
		t.Fatal("submitted a frame after the terminal closed")
	}
}
