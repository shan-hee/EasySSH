package app

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/easyssh/shared/monitoring"
	"github.com/easyssh/shared/protocol"
)

func (g *DesktopGateway) handleMonitor(w http.ResponseWriter, r *http.Request) {
	if !g.validateRequest(r) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if g.monitor == nil {
		http.Error(w, "monitor service is unavailable", http.StatusServiceUnavailable)
		return
	}

	serverID := strings.TrimSpace(r.URL.Query().Get("serverId"))
	if serverID == "" {
		serverID = strings.TrimSpace(r.URL.Query().Get("server_id"))
	}
	if serverID == "" {
		http.Error(w, "server id is required", http.StatusBadRequest)
		return
	}

	interval := time.Duration(parsePositiveInt(r.URL.Query().Get("interval"), 2)) * time.Second
	if interval < time.Second {
		interval = time.Second
	}
	if interval > 10*time.Second {
		interval = 10 * time.Second
	}

	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true,
	})
	if err != nil {
		log.Printf("desktop monitor websocket accept failed: %v", err)
		return
	}
	defer conn.Close(websocket.StatusNormalClosure, "closed")

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	writeMu := &sync.Mutex{}
	writeJSON := func(value any) error {
		data, err := json.Marshal(value)
		if err != nil {
			return err
		}
		writeMu.Lock()
		defer writeMu.Unlock()
		writeCtx, cancelWrite := context.WithTimeout(ctx, desktopGatewayWriteTimeout)
		defer cancelWrite()
		return conn.Write(writeCtx, websocket.MessageText, data)
	}
	writeBinary := func(data []byte) error {
		writeMu.Lock()
		defer writeMu.Unlock()
		writeCtx, cancelWrite := context.WithTimeout(ctx, desktopGatewayWriteTimeout)
		defer cancelWrite()
		return conn.Write(writeCtx, websocket.MessageBinary, data)
	}

	_ = writeJSON(protocol.MonitorHandshake{Type: string(protocol.MonitorServerMessageTypeHandshakeComplete), Status: "connecting"})
	_ = writeJSON(protocol.MonitorReady{Type: string(protocol.MonitorServerMessageTypeReady)})

	done := make(chan struct{})
	var closeOnce sync.Once
	closeDone := func() {
		closeOnce.Do(func() {
			close(done)
		})
	}

	readerDone := make(chan struct{})
	defer func() { cancel(); _ = conn.CloseNow(); <-readerDone }()
	go func() {
		defer close(readerDone)
		for {
			messageType, payload, err := conn.Read(ctx)
			if err != nil {
				closeDone()
				return
			}
			if messageType != websocket.MessageText {
				continue
			}
			var message protocol.MonitorPing
			if err := json.Unmarshal(payload, &message); err != nil {
				continue
			}
			if message.Type == string(protocol.MonitorClientMessageTypePing) {
				serverRecvTs := time.Now().UnixMilli()
				_ = writeJSON(protocol.MonitorPong{
					Type:         string(protocol.MonitorServerMessageTypePong),
					TS:           message.TS,
					ServerRecvTS: serverRecvTs,
					ServerSendTS: time.Now().UnixMilli(),
				})
			}
		}
	}()

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	var sampler monitoring.Sampler
	sendSnapshot := func() {
		timeout := maxInt(15000, int(interval.Milliseconds())+10000)
		sample, err := g.monitor.collect(ctx, DesktopMonitorCollectInput{
			ServerID:  serverID,
			TimeoutMs: timeout,
		})
		if err != nil {
			_ = writeJSON(protocol.MonitorError{Type: string(protocol.MonitorServerMessageTypeError),
				Message: err.Error()})
			return
		}
		metrics, err := encodeDesktopMonitorProto(sample, &sampler)
		if err != nil {
			_ = writeJSON(protocol.MonitorError{Type: string(protocol.MonitorServerMessageTypeError),
				Message: err.Error()})
			return
		}

		_ = writeBinary(metrics)
	}

	sendSnapshot()
	for {
		select {
		case <-ticker.C:
			sendSnapshot()
		case <-done:
			return
		case <-ctx.Done():
			return
		}
	}
}
