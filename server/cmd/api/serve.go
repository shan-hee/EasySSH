package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"sync/atomic"
	"time"

	"github.com/easyssh/shared/instanceactivation"
)

type instanceControl interface {
	Ready(context.Context) error
	Serving(context.Context) error
	Shutdown(context.Context) <-chan struct{}
}

// serveHTTP owns the bound listener. Until Serving confirms the launcher's
// durable commit, requests see 503 and no worker may dispatch restored work.
func serveHTTP(ctx context.Context, listener net.Listener, handler http.Handler, control instanceControl,
	prepare func() error, activate func()) (err error) {
	if err := prepare(); err != nil {
		return errors.Join(err, listener.Close())
	}
	if err := control.Ready(ctx); err != nil {
		return errors.Join(fmt.Errorf("instance readiness: %w", err), listener.Close())
	}

	requests, cancelRequests := context.WithCancel(context.Background())
	var ready atomic.Bool
	srv := &http.Server{
		BaseContext: func(net.Listener) context.Context { return requests },
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !ready.Load() {
				http.Error(w, "instance startup is in progress", http.StatusServiceUnavailable)
				return
			}
			handler.ServeHTTP(w, r)
		}),
		ReadTimeout:  time.Minute,
		WriteTimeout: 5 * time.Minute,
		IdleTimeout:  2 * time.Minute,
	}
	accepting := &instanceactivation.Listening{Listener: listener, Accepting: make(chan struct{})}
	done := make(chan struct{})
	var serveErr error
	go func() {
		defer close(done)
		serveErr = srv.Serve(accepting) // Serve closes its listener on every return.
	}()
	defer func() {
		ready.Store(false)
		cancelRequests()
		drain, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if stopErr := srv.Shutdown(drain); stopErr != nil {
			err = errors.Join(err, fmt.Errorf("drain HTTP requests: %w", stopErr), srv.Close())
		}
		<-done
		if serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
			err = errors.Join(err, fmt.Errorf("serve HTTP: %w", serveErr))
		}
	}()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return nil
	case <-accepting.Accepting:
	}
	if err := control.Serving(ctx); err != nil {
		return fmt.Errorf("commit instance activation: %w", err)
	}
	// A failed listener or termination during the handshake must not start workers.
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return nil
	default:
	}
	activate()
	ready.Store(true)
	select {
	case <-ctx.Done():
	case <-control.Shutdown(requests):
	case <-done:
	}
	return nil
}

func stopWorker(name string, stop func(context.Context) error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := stop(ctx); err != nil {
		log.Printf("Incomplete shutdown of %s: %v", name, err)
	}
}
