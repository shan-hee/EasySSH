package retention

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestRunAppliesEachPeriodAndSkipsCategoriesKeptForever(t *testing.T) {
	var taskCutoff, logCutoff time.Time
	content := 0
	current := Policy{TaskDays: 30, LogDays: 0}
	service := &Service{
		Policy: func(context.Context) (Policy, error) { return current, nil },
		Tasks: func(_ context.Context, before time.Time) (int64, error) {
			taskCutoff = before
			return 4, nil
		},
		Logs: func(_ context.Context, before time.Time) (int64, error) {
			logCutoff = before
			return 9, nil
		},
		Content: func(context.Context) error { content++; return nil },
	}
	started := time.Now()
	result, err := service.Run(context.Background())
	if err != nil || result.Tasks != 4 || result.Logs != 0 || content != 1 {
		t.Fatalf("first run: %+v %v content=%d", result, err, content)
	}
	if !logCutoff.IsZero() {
		t.Fatal("logs kept forever were cleaned")
	}
	if age := started.Sub(taskCutoff); age < 29*24*time.Hour || age > 31*24*time.Hour {
		t.Fatalf("task cutoff is %v before now", age)
	}
	// A changed setting applies to the next run without a restart.
	current = Policy{TaskDays: 0, LogDays: 7}
	taskCutoff = time.Time{}
	result, err = service.Run(context.Background())
	if err != nil || result.Tasks != 0 || result.Logs != 9 || !taskCutoff.IsZero() {
		t.Fatalf("second run: %+v %v", result, err)
	}
	if age := time.Now().Sub(logCutoff); age < 6*24*time.Hour || age > 8*24*time.Hour {
		t.Fatalf("log cutoff is %v before now", age)
	}
}

func TestRunReportsAFailedCategory(t *testing.T) {
	failure := errors.New("database is locked")
	logs := 0
	service := &Service{
		Policy: func(context.Context) (Policy, error) { return Policy{TaskDays: 90, LogDays: 90}, nil },
		Tasks:  func(context.Context, time.Time) (int64, error) { return 0, failure },
		Logs:   func(context.Context, time.Time) (int64, error) { logs++; return 0, nil },
	}
	if _, err := service.Run(context.Background()); !errors.Is(err, failure) || logs != 0 {
		t.Fatalf("failure hidden: %v logs=%d", err, logs)
	}
}

func TestStartRunsOnceImmediatelyAndStops(t *testing.T) {
	ran := make(chan struct{}, 1)
	service := &Service{
		Policy: func(context.Context) (Policy, error) { return Policy{}, nil },
		Tasks:  func(context.Context, time.Time) (int64, error) { return 0, nil },
		Logs:   func(context.Context, time.Time) (int64, error) { return 0, nil },
		Content: func(context.Context) error {
			select {
			case ran <- struct{}{}:
			default:
			}
			return nil
		},
	}
	service.Start(context.Background())
	service.Start(context.Background())
	select {
	case <-ran:
	case <-time.After(5 * time.Second):
		t.Fatal("no run after start")
	}
	service.Stop()
	service.Stop()
}

func TestRunReportsContentFailureAfterSuccessfulCategories(t *testing.T) {
	failure := errors.New("storage unavailable")
	service := &Service{
		Policy:  func(context.Context) (Policy, error) { return Policy{DeletedDays: 7}, nil },
		Deleted: func(context.Context, time.Time) (int64, error) { return 4, nil },
		Content: func(context.Context) error { return failure },
	}
	result, err := service.Run(t.Context())
	if !errors.Is(err, failure) || result.Deleted != 4 {
		t.Fatalf("partial progress or failure lost: %+v %v", result, err)
	}
}

func TestCanceledRunDoesNotBeginAnotherCategory(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	service := &Service{
		Policy:  func(context.Context) (Policy, error) { return Policy{TaskDays: 7, LogDays: 7}, nil },
		Tasks:   func(context.Context, time.Time) (int64, error) { cancel(); return 1, nil },
		Logs:    func(context.Context, time.Time) (int64, error) { t.Fatal("logs ran after cancellation"); return 0, nil },
		Content: func(context.Context) error { t.Fatal("content ran after cancellation"); return nil },
	}
	result, err := service.Run(ctx)
	if !errors.Is(err, context.Canceled) || result.Tasks != 1 {
		t.Fatalf("result=%+v err=%v", result, err)
	}
}
