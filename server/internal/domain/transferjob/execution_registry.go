package transferjob

import (
	"context"
	"sync"

	"github.com/google/uuid"
)

// jobExecutions is shared by upload staging and queued dispatch. A canceled
// owner remains registered until its resources have been released: a queue
// redelivery must not run while the previous attempt is still unwinding.
type jobExecutions struct {
	mu     sync.Mutex
	active map[uuid.UUID]context.CancelFunc
}

func (jobs *jobExecutions) begin(parent context.Context, id uuid.UUID) (context.Context, func(), bool) {
	jobs.mu.Lock()
	defer jobs.mu.Unlock()
	if jobs.active[id] != nil {
		return nil, nil, false
	}
	if jobs.active == nil {
		jobs.active = make(map[uuid.UUID]context.CancelFunc)
	}
	ctx, cancel := context.WithCancel(parent)
	jobs.active[id] = cancel
	finish := sync.OnceFunc(func() {
		cancel()
		jobs.mu.Lock()
		delete(jobs.active, id)
		jobs.mu.Unlock()
	})
	return ctx, finish, true
}

func (jobs *jobExecutions) cancel(id uuid.UUID) {
	jobs.mu.Lock()
	cancel := jobs.active[id]
	jobs.mu.Unlock()
	if cancel != nil {
		cancel()
	}
}
