package ws

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"sync"
	"time"

	"github.com/easyssh/server/internal/domain/operationrecord"
	"github.com/easyssh/shared/protocol"
	"github.com/google/uuid"
)

type terminalOperationRecord struct {
	Actor          protocol.Actor
	ServerID       uuid.UUID
	ServerName     string
	SessionID      string
	ClientIP       string
	ClientPort     int
	TerminalType   string
	StartedAt      time.Time
	EstablishedAt  *time.Time
	FinishedAt     *time.Time
	Status         operationrecord.Status
	ErrorMessage   string
	CloseReason    string
	LifecycleEvent string
}

func (h *TerminalHandler) upsertTerminalOperationRecord(ctx context.Context, input terminalOperationRecord) error {
	if h.operationRecords == nil || !input.Actor.Valid() || input.ServerID == uuid.Nil || input.SessionID == "" {
		return errors.New("connection record identity or storage is unavailable")
	}

	detail, _ := json.Marshal(map[string]interface{}{
		"client_ip":       input.ClientIP,
		"client_port":     input.ClientPort,
		"terminal_type":   input.TerminalType,
		"close_reason":    input.CloseReason,
		"lifecycle_event": input.LifecycleEvent,
	})

	var durationMs int64
	if input.FinishedAt != nil && input.EstablishedAt != nil {
		durationMs = max(0, input.FinishedAt.Sub(*input.EstablishedAt).Milliseconds())
	}

	now := time.Now()
	record := &operationrecord.OperationRecord{
		Actor:         input.Actor,
		Type:          operationrecord.TypeConnection,
		Action:        "ssh_session",
		Status:        input.Status,
		ServerID:      &input.ServerID,
		ServerName:    input.ServerName,
		Title:         "SSH session",
		Resource:      input.SessionID,
		Source:        "manual",
		IP:            input.ClientIP,
		StartedAt:     &input.StartedAt,
		EstablishedAt: input.EstablishedAt,
		FinishedAt:    input.FinishedAt,
		DurationMs:    durationMs,
		ErrorMessage:  input.ErrorMessage,
		DetailJSON:    string(detail),
		SourceTable:   "terminal_sessions",
		SourceID:      input.SessionID,
		CreatedAt:     input.StartedAt,
		UpdatedAt:     now,
		TotalCount:    1,
	}

	if input.Actor.GrantID != "" {
		record.Source = "share"
	}
	if input.Status == operationrecord.StatusSuccess {
		record.SuccessCount = 1
	}
	if input.Status == operationrecord.StatusFailure {
		record.FailureCount = 1
	}
	return h.operationRecords.Upsert(ctx, record)
}

// terminalActivity serializes the intent, established, heartbeat and final
// writes. A late initializer cannot overwrite a timeout or cancellation.
type terminalActivity struct {
	mu       sync.Mutex
	record   terminalOperationRecord
	finished bool
	persist  func(terminalOperationRecord) error
}

func (a *terminalActivity) observe() error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.finished {
		return nil
	}
	if err := a.persist(a.record); err != nil {
		return err
	}
	a.record.LifecycleEvent = ""
	return nil
}

func (a *terminalActivity) identify(name, host string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.finished {
		return
	}
	if name == "" {
		name = host
	}
	a.record.ServerName = name
}

func (a *terminalActivity) setError(code, message string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.finished {
		a.record.ErrorMessage = code + ": " + message
	}
}

func (a *terminalActivity) setCloseReason(reason string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.finished && reason != "" {
		a.record.CloseReason = reason
	}
}

func (a *terminalActivity) establish() error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.finished {
		return context.Canceled
	}
	// Do not report a successful connection if the running state was rejected.
	next := a.record
	now := time.Now().UTC()
	next.EstablishedAt, next.Status, next.LifecycleEvent = &now, operationrecord.StatusRunning, "ready"
	if err := a.persist(next); err != nil {
		return err
	}
	a.record = next
	a.record.LifecycleEvent = ""
	return nil
}

func (a *terminalActivity) finish(ctx context.Context) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.finished {
		return
	}
	a.finished = true
	now := time.Now().UTC()
	a.record.FinishedAt = &now
	a.record.LifecycleEvent = "closed"
	switch a.record.CloseReason {
	case "client_closed", "user_closed", "remote_eof":
		a.record.Status = operationrecord.StatusSuccess
	case "server_shutdown", "process_interrupted", "network_error", "websocket_error", "ssh_error":
		a.record.Status = operationrecord.StatusUnknown
		a.record.LifecycleEvent = "interrupted"
	case "auth_failed", "initialization_timeout":
		a.record.Status = operationrecord.StatusFailure
		a.record.LifecycleEvent = "failed"
	default:
		switch {
		case errors.Is(ctx.Err(), context.Canceled):
			a.record.Status = operationrecord.StatusCanceled
			a.record.LifecycleEvent = "closed"
		case a.record.EstablishedAt != nil:
			// Direct callers that do not observe a transport reason retain the
			// historical graceful-close behavior. The WebSocket stream always
			// supplies an explicit reason before finishing.
			a.record.Status = operationrecord.StatusSuccess
			a.record.LifecycleEvent = "closed"
		default:
			a.record.Status = operationrecord.StatusFailure
			a.record.LifecycleEvent = "failed"
		}
	}
	if err := a.persist(a.record); err != nil {
		log.Printf("[Terminal] save connection outcome failed: session=%s error=%v", a.record.SessionID, err)
	}
}

// Only persist confirmed liveness; restart recovery must not invent an end time.
func (a *terminalActivity) heartbeat(ctx context.Context, stop context.CancelFunc) {
	ticker := time.NewTicker(20 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := a.observe(); err != nil {
				log.Printf("[Terminal] save connection observation failed: %v", err)
				stop()
				return
			}
		}
	}
}
