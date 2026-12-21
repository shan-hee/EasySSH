package main

import (
	"context"
	"errors"
	"net"
	"net/http"
	"sync/atomic"
	"testing"
	"time"
)

type testControl struct {
	readyErr error
	commit   func(context.Context) error
	started  chan struct{}
	stop     chan struct{}
}

func (c testControl) Ready(context.Context) error       { return c.readyErr }
func (c testControl) Serving(ctx context.Context) error { return c.commit(ctx) }
func (c testControl) Shutdown(context.Context) <-chan struct{} {
	close(c.started)
	return c.stop
}

type countedListener struct {
	net.Listener
	closes atomic.Int32
}

func (l *countedListener) Close() error {
	l.closes.Add(1)
	return l.Listener.Close()
}

func listenLocal(t *testing.T) *countedListener {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = l.Close() })
	return &countedListener{Listener: l}
}

func TestServeRollsBackStartup(t *testing.T) {
	failure := errors.New("candidate rejected")
	for _, phase := range []string{"prepare", "ready", "commit"} {
		t.Run(phase, func(t *testing.T) {
			l := listenLocal(t)
			control := testControl{commit: func(context.Context) error { return failure }}
			if phase == "ready" {
				control.readyErr = failure
			}
			prepare := func() error {
				if phase == "prepare" {
					return failure
				}
				return nil
			}
			activated := false
			err := serveHTTP(t.Context(), l, http.NotFoundHandler(), control, prepare, func() { activated = true })
			if !errors.Is(err, failure) || activated || l.closes.Load() != 1 {
				t.Fatalf("err=%v, activated=%t, listener closes=%d", err, activated, l.closes.Load())
			}
		})
	}
}

func TestServeGatesRequestsUntilCommitAndDrainsOnShutdown(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	l := listenLocal(t)
	committing, commit := make(chan struct{}), make(chan struct{})
	control := testControl{
		started: make(chan struct{}), stop: make(chan struct{}),
		commit: func(ctx context.Context) error {
			close(committing)
			select {
			case <-commit:
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		},
	}
	entered, drained := make(chan struct{}), make(chan struct{})
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/stream" {
			close(entered)
			<-r.Context().Done()
			close(drained)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	done := make(chan error, 1)
	var active atomic.Bool
	go func() {
		done <- serveHTTP(ctx, l, handler, control, func() error { return nil }, func() { active.Store(true) })
	}()
	wait := func(ch <-chan struct{}) {
		t.Helper()
		select {
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		case err := <-done:
			t.Fatalf("server stopped unexpectedly: %v", err)
		case <-ch:
		}
	}
	client := &http.Client{Transport: &http.Transport{DisableKeepAlives: true}, Timeout: 5 * time.Second}
	defer client.CloseIdleConnections()
	url := "http://" + l.Addr().String()
	check := func(want int, wantActive bool) {
		t.Helper()
		resp, err := client.Get(url)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != want || active.Load() != wantActive {
			t.Fatalf("status=%d active=%t; want %d %t", resp.StatusCode, active.Load(), want, wantActive)
		}
	}
	wait(committing)
	check(http.StatusServiceUnavailable, false)
	close(commit)
	wait(control.started)
	check(http.StatusNoContent, true)
	streamDone := make(chan struct{})
	go func() {
		defer close(streamDone)
		if resp, err := client.Get(url + "/stream"); err == nil {
			resp.Body.Close()
		}
	}()
	wait(entered)
	close(control.stop)
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	select {
	case <-drained:
	default:
		t.Fatal("serve returned before active handler drained")
	}
	<-streamDone
	if n := l.closes.Load(); n != 1 {
		t.Fatalf("listener closed %d times", n)
	}
}
