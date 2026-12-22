package main

import (
	"context"
	"fmt"
	"log"
	"net"
	"net/http"
	"sync"

	"github.com/easyssh/server/internal/lifecycle"
)

// All executors stay behind the queue's start gate until the launcher
// commits this instance. Binding the port is part of startup, not readiness.
func (app *application) serve(ctx context.Context, router http.Handler) error {
	addr := fmt.Sprintf(":%d", app.config.Server.Port)
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		return fmt.Errorf("listen on %s: %w", addr, err)
	}
	// Until Serve takes ownership, preparation failures must release the port.
	handedOff := false
	defer func() {
		if !handedOff {
			_ = listener.Close()
		}
	}()

	if err := app.files.transfers.RecoverInterrupted(ctx); err != nil {
		return fmt.Errorf("recover interrupted transfers: %w", err)
	}
	workers, cancel := context.WithCancel(context.WithoutCancel(ctx))
	var grants sync.WaitGroup
	defer func() { cancel(); grants.Wait() }()
	if err := app.tasks.queue.Start(workers); err != nil {
		return fmt.Errorf("start database job queue: %w", err)
	}
	if err := app.tasks.scheduler.Prepare(); err != nil {
		if app.launcher != nil {
			return fmt.Errorf("prepare scheduler: %w", err)
		}
		log.Printf("Warning: Failed to prepare task scheduler: %v", err)
	}
	handedOff = true
	return lifecycle.Serve(ctx, listener, router, app.launcher, func() {
		close(app.tasks.startGate)
		app.tasks.scheduler.Start()
		grants.Go(func() {
			if err := app.identity.grants.Run(workers); err != nil && workers.Err() == nil {
				log.Printf("grant session maintenance: %v", err)
			}
		})
		app.tasks.inbox.Start(workers)
		app.assistant.bridge.Start(workers)
		app.tasks.retention.Start(workers)
		app.tasks.localData.Start(workers)
		app.files.transfers.StartMaintenance(workers)
		log.Printf("🚀 EasySSH (%s) listening on %s", app.config.Server.Env, listener.Addr())
	})
}
