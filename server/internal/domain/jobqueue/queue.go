package jobqueue

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"os"
	"sync"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/shared/protocol"
	"github.com/google/uuid"
)

type Handler func(ctx context.Context, job *Job) error

type Enqueuer interface {
	Enqueue(ctx context.Context, kind, sourceType, sourceID string, payload interface{}, options EnqueueOptions) (*Job, error)
	CancelBySource(ctx context.Context, sourceType, sourceID string) error
}

type Queue interface {
	Enqueuer
	NotifyEnqueued()
	Register(kind string, handler Handler)
	SetAccessRejectionHandler(func(context.Context, *Job, error) error)
	Start(ctx context.Context) error
	Stop()
	SetMaxConcurrency(maxConcurrency int)
	RuntimeStatus(ctx context.Context) (RuntimeStatus, error)
}

type Options struct {
	Restore          func(context.Context, protocol.Actor) (access.Scope, error)
	OnAccessRejected func(context.Context, *Job, error) error
	// StartGate delays background work until instance activation is committed.
	// A nil gate preserves the existing startup behavior.
	StartGate            <-chan struct{}
	MaxConcurrency       int
	FallbackPollInterval time.Duration
	LeaseDuration        time.Duration
	Retention            time.Duration
}

type RuntimeStatus = protocol.JobQueueRuntimeStatus

type queue struct {
	repo Repository
	opts Options

	handlerMu sync.RWMutex
	handlers  map[string]Handler

	runningMu      sync.Mutex
	running        map[uuid.UUID]context.CancelFunc
	capacityMu     sync.Mutex
	maxConcurrency int
	active         int
	wakeCh         chan struct{}

	ctx         context.Context
	cancel      context.CancelFunc
	wg          sync.WaitGroup
	lifecycleMu sync.Mutex
}

func New(repo Repository, options Options) Queue {
	if options.MaxConcurrency < 1 {
		options.MaxConcurrency = 2
	}
	if options.FallbackPollInterval <= 0 {
		options.FallbackPollInterval = 2 * time.Second
	}
	if options.LeaseDuration < 15*time.Second {
		options.LeaseDuration = 60 * time.Second
	}
	if options.Retention <= 0 {
		options.Retention = 3 * 24 * time.Hour
	}
	return &queue{
		repo: repo, opts: options,
		handlers: make(map[string]Handler), running: make(map[uuid.UUID]context.CancelFunc),
		maxConcurrency: options.MaxConcurrency, wakeCh: make(chan struct{}, 1),
	}
}

func (q *queue) Register(kind string, handler Handler) {
	q.handlerMu.Lock()
	defer q.handlerMu.Unlock()
	if kind == "" || handler == nil {
		return
	}
	q.handlers[kind] = handler
}

func (q *queue) Enqueue(ctx context.Context, kind, sourceType, sourceID string, payload interface{}, options EnqueueOptions) (*Job, error) {
	if kind == "" || sourceType == "" || sourceID == "" {
		return nil, errors.New("job kind, source type and source id are required")
	}
	var actor protocol.Actor
	if requiresAccess(kind) {
		scope, err := access.FromContext(ctx)
		if err != nil {
			return nil, err
		}
		if err := scope.Check(ctx, access.Requirement{Action: protocol.WorkspaceRead}); err != nil {
			return nil, err
		}
		actor = scope.Actor()
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	job := &Job{
		Actor: actor, Kind: kind, SourceType: sourceType, SourceID: sourceID, PayloadJSON: string(raw),
		Status: StatusQueued, AvailableAt: options.AvailableAt, MaxAttempts: options.MaxAttempts, Priority: options.Priority,
	}
	if options.DedupeKey != "" {
		job.DedupeKey = &options.DedupeKey
	}
	if err := q.repo.Create(ctx, job); err != nil {
		return nil, err
	}
	q.wake()
	return job, nil
}

// NotifyEnqueued wakes workers after an execution outbox has committed in a
// source transaction. The queue's polling path still observes durable jobs.
func (q *queue) NotifyEnqueued() { q.wake() }

func (q *queue) SetMaxConcurrency(maxConcurrency int) {
	if maxConcurrency < 1 {
		return
	}
	q.capacityMu.Lock()
	previous := q.maxConcurrency
	q.maxConcurrency = maxConcurrency
	q.capacityMu.Unlock()
	if maxConcurrency > previous {
		q.wake()
	}
}

func (q *queue) RuntimeStatus(ctx context.Context) (RuntimeStatus, error) {
	queued, err := q.repo.CountQueued(ctx)
	if err != nil {
		return RuntimeStatus{}, err
	}
	q.capacityMu.Lock()
	status := RuntimeStatus{
		MaxConcurrency: q.maxConcurrency,
		Active:         q.active,
		Queued:         queued,
		ScalingDown:    q.active > q.maxConcurrency,
	}
	q.capacityMu.Unlock()
	return status, nil
}

func (q *queue) CancelBySource(ctx context.Context, sourceType, sourceID string) error {
	ids, err := q.repo.CancelBySource(ctx, sourceType, sourceID)
	if err != nil {
		return err
	}
	q.runningMu.Lock()
	for _, id := range ids {
		if cancel := q.running[id]; cancel != nil {
			cancel()
		}
	}
	q.runningMu.Unlock()
	return nil
}

func (q *queue) Start(ctx context.Context) error {
	q.lifecycleMu.Lock()
	defer q.lifecycleMu.Unlock()
	if q.ctx != nil {
		return q.ctx.Err()
	}
	// Publish a running queue only after recovery succeeds. A transient failure
	// must not turn the next Start into a no-op.
	if err := ctx.Err(); err != nil {
		return err
	}
	recovered, err := q.repo.RecoverExpiredLeases(ctx, time.Now())
	if err != nil {
		return fmt.Errorf("recover expired job leases: %w", err)
	}
	if recovered > 0 {
		log.Printf("[JobQueue] recovered %d expired job leases", recovered)
	}
	q.ctx, q.cancel = context.WithCancel(ctx)
	q.wg.Add(2)
	go q.dispatch()
	go q.recoverExpiredLeases()
	q.wake()
	return nil
}

func (q *queue) Stop() {
	q.lifecycleMu.Lock()
	cancel := q.cancel
	q.lifecycleMu.Unlock()
	if cancel != nil {
		// Both workers and all running handlers inherit the queue context.
		cancel()
		q.wg.Wait()
	}
}

func (q *queue) awaitStart() bool {
	if q.opts.StartGate == nil {
		return true
	}
	select {
	case <-q.ctx.Done():
		return false
	case <-q.opts.StartGate:
		return true
	}
}

func (q *queue) dispatch() {
	defer q.wg.Done()
	if !q.awaitStart() {
		return
	}
	hostname, _ := os.Hostname()
	dispatcherID := fmt.Sprintf("%s:%d:%s", hostname, os.Getpid(), uuid.NewString()[:8])
	ticker := time.NewTicker(q.opts.FallbackPollInterval)
	defer ticker.Stop()
	for {
		select {
		case <-q.ctx.Done():
			return
		case <-q.wakeCh:
		case <-ticker.C:
		}
		q.drain(dispatcherID)
	}
}

func (q *queue) drain(dispatcherID string) {
	for q.reserveCapacity() {
		workerID := fmt.Sprintf("%s:%s", dispatcherID, uuid.NewString()[:8])
		job, err := q.repo.Claim(q.ctx, workerID, q.opts.LeaseDuration)
		if err != nil {
			q.releaseCapacity()
			if !errors.Is(err, ErrNoJobAvailable) && !errors.Is(err, context.Canceled) {
				log.Printf("[JobQueue] claim failed: dispatcher=%s error=%v", dispatcherID, err)
			}
			return
		}
		q.wg.Add(1)
		go q.execute(workerID, job)
	}
}

func (q *queue) execute(workerID string, job *Job) {
	defer q.wg.Done()
	defer func() {
		q.releaseCapacity()
		q.wake()
	}()
	q.process(workerID, job)
}

func (q *queue) reserveCapacity() bool {
	q.capacityMu.Lock()
	defer q.capacityMu.Unlock()
	if q.active >= q.maxConcurrency {
		return false
	}
	q.active++
	return true
}

func (q *queue) releaseCapacity() {
	q.capacityMu.Lock()
	if q.active > 0 {
		q.active--
	}
	q.capacityMu.Unlock()
}

func (q *queue) wake() {
	select {
	case q.wakeCh <- struct{}{}:
	default:
	}
}

func (q *queue) process(workerID string, job *Job) {
	if job == nil {
		return
	}
	running, err := q.repo.MarkRunning(q.ctx, job.ID, workerID)
	if err != nil || !running {
		return
	}

	handlerCtx, cancel := context.WithCancel(q.ctx)
	q.runningMu.Lock()
	q.running[job.ID] = cancel
	q.runningMu.Unlock()
	defer func() {
		cancel()
		q.runningMu.Lock()
		delete(q.running, job.ID)
		q.runningMu.Unlock()
	}()
	active, heartbeatErr := q.repo.Heartbeat(q.ctx, job.ID, workerID, q.opts.LeaseDuration)
	if heartbeatErr != nil || !active {
		return
	}

	heartbeatDone := make(chan struct{})
	go q.heartbeat(handlerCtx, cancel, heartbeatDone, workerID, job.ID)

	q.handlerMu.RLock()
	handler := q.handlers[job.Kind]
	q.handlerMu.RUnlock()
	var accessErr error
	if requiresAccess(job.Kind) {
		if q.opts.Restore == nil {
			accessErr = access.ErrUnauthenticated
		} else {
			var scope access.Scope
			scope, accessErr = q.opts.Restore(handlerCtx, job.Actor)
			if accessErr == nil {
				handlerCtx = access.WithScope(handlerCtx, scope)
			}
		}
	}
	if accessErr != nil {
		cancel()
		<-heartbeatDone
		if q.opts.OnAccessRejected != nil {
			if rejectErr := q.opts.OnAccessRejected(q.ctx, job, accessErr); rejectErr != nil {
				_, _ = q.repo.Fail(q.ctx, job.ID, workerID, rejectErr.Error(), time.Now().Add(retryBackoff(job.Attempt)))
				return
			}
		}
		_, _ = q.repo.Reject(q.ctx, job.ID, workerID, accessErr.Error())
		return
	}
	if handler == nil {
		err = fmt.Errorf("no handler registered for job kind %s", job.Kind)
	} else {
		err = invokeHandler(handlerCtx, handler, job)
	}
	cancel()
	<-heartbeatDone

	if q.ctx.Err() != nil {
		return
	}
	if err == nil {
		_, completeErr := q.repo.Complete(q.ctx, job.ID, workerID)
		if completeErr != nil {
			log.Printf("[JobQueue] complete failed: job=%s error=%v", job.ID, completeErr)
		}
		return
	}

	backoff := retryBackoff(job.Attempt)
	_, failErr := q.repo.Fail(q.ctx, job.ID, workerID, err.Error(), time.Now().Add(backoff))
	if failErr != nil {
		log.Printf("[JobQueue] fail transition failed: job=%s error=%v", job.ID, failErr)
	}
}

func (q *queue) recoverExpiredLeases() {
	defer q.wg.Done()
	if !q.awaitStart() {
		return
	}
	interval := q.opts.LeaseDuration / 2
	if interval < 10*time.Second {
		interval = 10 * time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	cleanupTicker := time.NewTicker(24 * time.Hour)
	defer cleanupTicker.Stop()
	q.cleanupTerminalJobs()
	for {
		select {
		case <-q.ctx.Done():
			return
		case now := <-ticker.C:
			recovered, err := q.repo.RecoverExpiredLeases(q.ctx, now)
			if err != nil && !errors.Is(err, context.Canceled) {
				log.Printf("[JobQueue] recover expired leases failed: %v", err)
			} else if recovered > 0 {
				log.Printf("[JobQueue] recovered %d expired job leases", recovered)
				q.wake()
			}
		case <-cleanupTicker.C:
			q.cleanupTerminalJobs()
		}
	}
}

func (q *queue) cleanupTerminalJobs() {
	deleted, err := q.repo.CleanupTerminalBefore(q.ctx, time.Now().UTC().Add(-q.opts.Retention))
	if err != nil && !errors.Is(err, context.Canceled) {
		log.Printf("[JobQueue] cleanup terminal jobs failed: %v", err)
	} else if deleted > 0 {
		log.Printf("[JobQueue] cleaned up %d terminal jobs", deleted)
	}
}

func invokeHandler(ctx context.Context, handler Handler, job *Job) (err error) {
	defer func() {
		if recovered := recover(); recovered != nil {
			err = fmt.Errorf("job handler panic: %v", recovered)
		}
	}()
	return handler(ctx, job)
}

func (q *queue) heartbeat(ctx context.Context, cancel context.CancelFunc, done chan<- struct{}, workerID string, jobID uuid.UUID) {
	defer close(done)
	interval := q.opts.LeaseDuration / 3
	if interval < 5*time.Second {
		interval = 5 * time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			active, err := q.repo.Heartbeat(q.ctx, jobID, workerID, q.opts.LeaseDuration)
			if err != nil || !active {
				cancel()
				return
			}
		}
	}
}

func retryBackoff(attempt int) time.Duration {
	if attempt < 1 {
		attempt = 1
	}
	seconds := math.Pow(2, float64(attempt-1))
	if seconds > 60 {
		seconds = 60
	}
	return time.Duration(seconds) * time.Second
}

func requiresAccess(kind string) bool {
	return kind == "task.execute" || kind == "batch.execute" || kind == "transfer.execute" || kind == "ops_context.collect"
}

// Configured before Start, together with kind handlers.
func (q *queue) SetAccessRejectionHandler(handler func(context.Context, *Job, error) error) {
	q.opts.OnAccessRejected = handler
}
