// Package lifecycle coordinates acceptance, activation and HTTP shutdown.
package lifecycle

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"sync/atomic"
	"time"

	"github.com/easyssh/shared/instanceactivation"
)

// Activation is the child side of the managed instance protocol. The
// instanceactivation.Client implementation also handles standalone mode.
type Activation interface {
	Ready(context.Context) error
	Serving(context.Context) error
	Shutdown(context.Context) <-chan struct{}
}

// Serve owns the HTTP accept loop, not the lifetime of the application services.
// Requests receive 503 until the launcher commits and start has returned.
// On every post-bind failure, drain (or force-close) HTTP before returning to
// the caller, which can then safely stop background services and close the DB.
func Serve(ctx context.Context, listener net.Listener, handler http.Handler, launcher Activation, start func()) (err error) {
	if err := launcher.Ready(ctx); err != nil {
		_ = listener.Close()
		return fmt.Errorf("report instance readiness: %w", err)
	}

	var ready atomic.Bool
	srv := &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !ready.Load() {
				http.Error(w, "instance startup is in progress", http.StatusServiceUnavailable)
				return
			}
			handler.ServeHTTP(w, r)
		}),
		ReadTimeout:  60 * time.Second,
		WriteTimeout: 300 * time.Second,
		IdleTimeout:  120 * time.Second,
	}
	accepting := &instanceactivation.Listening{Listener: listener, Accepting: make(chan struct{})}
	served := make(chan struct{})
	var serveErr error
	go func() {
		defer close(served)
		// http.Server.Serve owns and closes the listener on every return path.
		serveErr = srv.Serve(accepting)
	}()
	defer func() {
		ready.Store(false)
		deadline, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if stopErr := srv.Shutdown(deadline); stopErr != nil {
			_ = srv.Close()
			err = errors.Join(err, fmt.Errorf("drain HTTP: %w", stopErr))
		}
		<-served
		if !errors.Is(serveErr, http.ErrServerClosed) {
			err = errors.Join(err, serveErr)
		}
	}()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-served:
		return nil
	case <-accepting.Accepting:
	}
	if err := launcher.Serving(ctx); err != nil {
		return fmt.Errorf("commit instance activation: %w", err)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	select {
	case <-served:
		return nil
	default:
	}
	start()
	ready.Store(true)
	watch, cancel := context.WithCancel(ctx)
	defer cancel()
	select {
	case <-ctx.Done():
	case <-launcher.Shutdown(watch):
	case <-served:
	}
	return nil
}
