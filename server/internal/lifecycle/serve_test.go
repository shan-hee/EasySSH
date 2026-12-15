package lifecycle

import (
	"context"
	"errors"
	"net"
	"net/http"
	"sync/atomic"
	"testing"
	"time"
)

type launchProbe struct {
	readyErr error
	commit   func(context.Context) error
	shutdown chan struct{}
}

func (p launchProbe) Ready(context.Context) error              { return p.readyErr }
func (p launchProbe) Serving(ctx context.Context) error        { return p.commit(ctx) }
func (p launchProbe) Shutdown(context.Context) <-chan struct{} { return p.shutdown }

type countedListener struct {
	net.Listener
	closes atomic.Int32
}

func (l *countedListener) Close() error {
	l.closes.Add(1)
	return l.Listener.Close()
}

func testListener(t *testing.T) *countedListener {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	tracked := &countedListener{Listener: l}
	t.Cleanup(func() {
		if n := tracked.closes.Load(); n != 1 {
			_ = l.Close()
			t.Errorf("listener closed %d times; want exactly once", n)
		}
	})
	return tracked
}

func TestActivationGatesRequestsAndWorkers(t *testing.T) {
	listener := testListener(t)
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	entered := make(chan struct{})
	proceed := make(chan struct{})
	started := make(chan struct{})
	probe := launchProbe{shutdown: make(chan struct{}), commit: func(ctx context.Context) error {
		close(entered)
		select {
		case <-proceed:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}}
	done := make(chan error, 1)
	go func() {
		done <- Serve(ctx, listener, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) }), probe, func() { close(started) })
	}()
	select {
	case <-entered:
	case err := <-done:
		t.Fatalf("early shutdown: %v", err)
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	client := http.Client{Transport: &http.Transport{DisableKeepAlives: true}, Timeout: time.Second * 2}
	status := func() int {
		t.Helper()
		response, err := client.Get("http://" + listener.Addr().String() + "/")
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		return response.StatusCode
	}
	if got := status(); got != http.StatusServiceUnavailable {
		t.Fatalf("status before commit: %d", got)
	}
	select {
	case <-started:
		t.Fatal("workers started before commit")
	default:
	}
	close(proceed)
	select {
	case <-started:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	// Opening HTTP follows the start callback, never the reverse.
	for {
		code := status()
		if code == http.StatusNoContent {
			break
		}
		if code != http.StatusServiceUnavailable || ctx.Err() != nil {
			t.Fatalf("status after commit: %d", code)
		}
	}
	close(probe.shutdown)
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
}

func TestActivationFailureNeverStartsWorkers(t *testing.T) {
	failed := errors.New("activation failed")
	for name, probe := range map[string]launchProbe{
		"prepare": {readyErr: failed},
		"commit":  {commit: func(context.Context) error { return failed }},
	} {
		t.Run(name, func(t *testing.T) {
			l := testListener(t)
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			err := Serve(ctx, l, http.NotFoundHandler(), probe, func() { t.Error("started on failed activation") })
			if !errors.Is(err, failed) {
				t.Fatalf("got %v", err)
			}
			if l.closes.Load() == 0 {
				t.Fatal("listener still open")
			}
			if _, err := l.Accept(); !errors.Is(err, net.ErrClosed) {
				t.Fatalf("listener not closed: %v", err)
			}
		})
	}
}
