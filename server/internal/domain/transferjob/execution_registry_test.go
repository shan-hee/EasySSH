package transferjob

import (
	"context"
	"testing"

	"github.com/google/uuid"
)

func TestExecutionReservationHeldUntilRelease(t *testing.T) {
	var jobs jobExecutions
	id := uuid.New()
	ctx, finish, ok := jobs.begin(t.Context(), id)
	if !ok {
		t.Fatal("first owner rejected")
	}
	other, done, ok := jobs.begin(t.Context(), uuid.New())
	if !ok {
		t.Fatal("unrelated job blocked")
	}
	defer done()
	jobs.cancel(id)
	if ctx.Err() != context.Canceled || other.Err() != nil {
		t.Fatal("cancellation crossed job boundaries")
	}
	if _, _, ok := jobs.begin(t.Context(), id); ok {
		t.Fatal("redelivery raced cleanup")
	}
	finish()
	next, release, ok := jobs.begin(t.Context(), id)
	if !ok {
		t.Fatal("released job could not restart")
	}
	defer release()
	finish() // stale release must not remove a new owner
	if _, _, ok := jobs.begin(t.Context(), id); ok {
		t.Fatal("duplicate cleanup removed the current owner")
	}
	jobs.cancel(id)
	if next.Err() != context.Canceled {
		t.Fatal("new owner was not canceled")
	}
}
