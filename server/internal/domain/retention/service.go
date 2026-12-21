// Package retention removes finished records once they are older than the
// period chosen in system settings. It is the only place that deletes records
// by age: each domain supplies how to delete, never when.
package retention

import (
	"context"
	"errors"
	"fmt"
	"log"
	"sync"
	"time"

	policy "github.com/easyssh/shared/retention"
)

const interval = 24 * time.Hour

// Policy is the number of days each category is kept; 0 keeps it forever.
type Policy struct {
	TaskDays    int
	LogDays     int
	DeletedDays int
}

type Result struct {
	Tasks   int64
	Logs    int64
	Deleted int64
}

type Service struct {
	// Policy reads the current settings, so a change applies to the next run.
	Policy func(context.Context) (Policy, error)
	// Tasks and Logs remove records finished before the cutoff and report how many.
	Tasks func(context.Context, time.Time) (int64, error)
	Logs  func(context.Context, time.Time) (int64, error)
	// Deleted empties the recycle bin of entries removed before the cutoff.
	Deleted func(context.Context, time.Time) (int64, error)
	// Content removes stored bodies that no remaining record refers to.
	Content func(context.Context) error

	running sync.Mutex
	mu      sync.Mutex
	cancel  context.CancelFunc
	done    sync.WaitGroup
}

// Run applies the policy once. Scheduled and requested runs never overlap.
func (s *Service) Run(ctx context.Context) (Result, error) {
	s.running.Lock()
	defer s.running.Unlock()
	var result Result
	if err := ctx.Err(); err != nil {
		return result, err
	}
	current, err := s.Policy(ctx)
	if err != nil {
		return result, fmt.Errorf("read retention policy: %w", err)
	}
	// All categories share the same UTC cutoff. Retain partial counts when a
	// later step fails; callers must not report a failed body cleanup as success.
	now := time.Now().UTC()
	for _, step := range []struct {
		name   string
		days   int
		remove func(context.Context, time.Time) (int64, error)
		count  *int64
	}{
		{"tasks", current.TaskDays, s.Tasks, &result.Tasks},
		{"logs", current.LogDays, s.Logs, &result.Logs},
		{"recycle bin", current.DeletedDays, s.Deleted, &result.Deleted},
	} {
		if err := ctx.Err(); err != nil {
			return result, err
		}
		before, ok := policy.Cutoff(now, step.days)
		if !ok {
			continue
		}
		if step.remove == nil {
			return result, fmt.Errorf("missing %s cleanup", step.name)
		}
		*step.count, err = step.remove(ctx, before)
		if err != nil {
			return result, fmt.Errorf("clean %s: %w", step.name, err)
		}
	}
	if err := ctx.Err(); err != nil {
		return result, err
	}
	// Bodies can be shared by tasks and log entries. Clean them last.
	if s.Content != nil {
		if err := s.Content(ctx); err != nil {
			return result, fmt.Errorf("clean content: %w", err)
		}
	}
	return result, nil
}

// Start runs once now and then daily until Stop.
func (s *Service) Start(ctx context.Context) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancel != nil {
		return
	}
	ctx, s.cancel = context.WithCancel(ctx)
	s.done.Add(1)
	go func() {
		defer s.done.Done()
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			result, err := s.Run(ctx)
			if err != nil && !errors.Is(err, context.Canceled) {
				log.Printf("[Retention] cleanup failed: %v", err)
			} else if result.Tasks > 0 || result.Logs > 0 || result.Deleted > 0 {
				log.Printf("[Retention] removed %d task records, %d log entries and %d recycle bin entries", result.Tasks, result.Logs, result.Deleted)
			}
			select {
			case <-ticker.C:
			case <-ctx.Done():
				return
			}
		}
	}()
}

func (s *Service) Stop() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancel == nil {
		return
	}
	s.cancel()
	s.done.Wait()
	s.cancel = nil
}
