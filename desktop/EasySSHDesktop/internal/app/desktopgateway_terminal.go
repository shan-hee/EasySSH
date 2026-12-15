package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"github.com/easyssh/shared/protocol"
	"github.com/easyssh/shared/sftputil"
	"github.com/easyssh/shared/terminalwire"
	"golang.org/x/crypto/ssh"
)

type desktopGatewayTerminalInitResult struct {
	server     DesktopServer
	client     *ssh.Client
	session    *ssh.Session
	stdin      io.WriteCloser
	stdout     io.Reader
	stderr     io.Reader
	credential *DesktopSSHCredential
	err        error
}

type desktopGatewayTerminalRuntime struct {
	conn       *websocket.Conn
	writeMu    sync.Mutex
	promptMu   sync.Mutex
	prompts    map[string]chan protocol.TerminalAuthResponse
	hostKeys   map[string]chan protocol.TerminalHostKeyResponse
	serverName string
	serverID   string

	terminalMu    sync.Mutex
	stdin         io.Writer
	stdinMu       sync.Mutex
	session       *ssh.Session
	pendingResize *protocol.TerminalResize
}

func (g *DesktopGateway) handleTerminal(w http.ResponseWriter, r *http.Request) {
	if !g.validateRequest(r) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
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

	server, err := g.serverService.getByIDRaw(serverID)
	if err != nil {
		http.Error(w, "server not found", http.StatusNotFound)
		return
	}
	observation, err := g.activity.beginConnection(r.Context(), server)
	if err != nil {
		http.Error(w, "connection observation storage is unavailable", http.StatusServiceUnavailable)
		return
	}
	outcome, outcomeCode := DesktopActivityLogStatus("canceled"), "client_closed"
	var disconnectedAt time.Time
	defer func() { observation.finish(outcome, outcomeCode, disconnectedAt) }()
	cols := parsePositiveInt(r.URL.Query().Get("cols"), 80)
	rows := parsePositiveInt(r.URL.Query().Get("rows"), 24)

	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true,
	})
	if err != nil {
		log.Printf("desktop terminal websocket accept failed: %v", err)
		return
	}
	defer conn.Close(websocket.StatusNormalClosure, "closed")

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	runtime := &desktopGatewayTerminalRuntime{
		conn:     conn,
		prompts:  map[string]chan protocol.TerminalAuthResponse{},
		hostKeys: map[string]chan protocol.TerminalHostKeyResponse{},
		serverID: serverID,
	}

	done := make(chan struct{})
	var closeOnce sync.Once
	closeDone := func() {
		closeOnce.Do(func() {
			close(done)
			cancel()
		})
	}

	var terminalClientMu sync.RWMutex
	var terminalClient *ssh.Client
	var workers sync.WaitGroup
	spawn := func(work func()) { workers.Add(1); go func() { defer workers.Done(); work() }() }
	defer func() {
		cancel()
		terminalClientMu.Lock()
		client := terminalClient
		terminalClient = nil
		terminalClientMu.Unlock()
		if client != nil {
			_ = client.Close()
		}
		disconnectedAt = time.Now().UTC()
		_ = conn.CloseNow()
		workers.Wait()
		runtime.clearTerminalIO()
	}()

	var latency terminalwire.Latency
	refreshSSHLatency := func() {
		terminalClientMu.RLock()
		client := terminalClient
		terminalClientMu.RUnlock()
		if client == nil {
			return
		}
		latency.Refresh(spawn, func() (time.Duration, error) { return measureDesktopSSHLatency(ctx, client) })
	}

	onPing := func(ping protocol.TerminalPing) {
		_ = runtime.writeJSON(ctx, latency.Pong(ping))
		refreshSSHLatency()
	}

	var completionInFlight atomic.Bool
	onFetchCompletionData := func(options protocol.TerminalFetchCompletionData) {
		terminalClientMu.RLock()
		client := terminalClient
		terminalClientMu.RUnlock()
		if client == nil {
			g.sendTerminalCompletionData(ctx, runtime, nil, options)
			return
		}
		if !completionInFlight.CompareAndSwap(false, true) {
			return
		}
		spawn(func() {
			defer completionInFlight.Store(false)
			g.sendTerminalCompletionData(ctx, runtime, client, options)
		})
	}

	readerCtx, cancelReader := context.WithCancel(ctx)
	defer cancelReader()
	spawn(func() { runtime.readTerminalMessages(readerCtx, closeDone, onPing, onFetchCompletionData) })

	handshakeData, _ := json.Marshal(protocol.TerminalHandshake{Status: "connecting"})
	if err := runtime.writeJSON(ctx, protocol.TerminalEnvelope{
		Type: string(protocol.TerminalServerMessageTypeHandshakeComplete),
		Data: handshakeData,
	}); err != nil {
		return
	}

	initCtx, cancelInit := context.WithTimeout(ctx, desktopGatewayTerminalInitTimeout)
	defer cancelInit()

	init := g.initializeTerminalSession(initCtx, runtime, server, cols, rows)
	cancelInit()

	if init.err != nil {
		outcome = "failure"
		if errors.Is(init.err, context.Canceled) {
			outcome = "canceled"
		}
		if errors.Is(init.err, context.DeadlineExceeded) {
			outcome = "timeout"
		}
		code, message := classifyDesktopGatewayTerminalError(init.err)
		outcomeCode = code
		runtime.sendError(ctx, code, message)
		return
	}

	terminalClientMu.Lock()
	terminalClient = init.client
	terminalClientMu.Unlock()
	// Close the transport before waiting for I/O workers, even when cancellation
	// occurs while a writer owns the terminal input lock.
	stopTransport := sftputil.CloseOnCancel(ctx, init.client.Close)
	defer stopTransport()
	if err := observation.established(); err != nil {
		outcome, outcomeCode = "unknown", "connection_persistence_failed"
		runtime.sendError(ctx, outcomeCode, "connection state could not be saved")
		return
	}
	outcome, outcomeCode = "success", "connection_closed"
	spawn(func() { observation.heartbeat(ctx) })

	if init.credential != nil {
		g.serverService.setTemporaryCredential(serverID, init.server.connectionRevision, init.server.credentialDigest(), *init.credential)
	}

	runtime.setTerminalIO(init.stdin, init.session)

	connectedData, _ := json.Marshal(protocol.TerminalConnected{SessionID: observation.record.Item.SourceID})
	if err := runtime.writeJSON(ctx, protocol.TerminalEnvelope{
		Type: string(protocol.TerminalServerMessageTypeConnected),
		Data: connectedData,
	}); err != nil {
		return
	}
	refreshSSHLatency()
	sessionResult := make(chan error, 1)
	spawn(func() { g.serverService.detectAndPersistOSIfEmpty(ctx, init.server, init.client) })
	var outputWG sync.WaitGroup
	outputWG.Add(2)
	spawn(func() { defer outputWG.Done(); runtime.copyTerminalOutput(ctx, init.stdout, cancel) })
	spawn(func() { defer outputWG.Done(); runtime.copyTerminalOutput(ctx, init.stderr, cancel) })
	spawn(func() {
		err := init.session.Wait()
		outputWG.Wait()
		sessionResult <- err
		if err != nil && !errors.Is(err, io.EOF) {
			message := strings.ToLower(err.Error())
			if !strings.Contains(message, "closed") {
				log.Printf("desktop terminal session ended: %v", err)
			}
		}
		closeDone()
	})

	select {
	case <-done:
	case <-ctx.Done():
	}

	select {
	case err := <-sessionResult:
		var exitErr *ssh.ExitError
		if err != nil && !errors.As(err, &exitErr) {
			outcome, outcomeCode = "unknown", "remote_transport_lost"
		}
	default:
	}
	_ = runtime.writeJSON(ctx, protocol.TerminalEnvelope{Type: string(protocol.TerminalServerMessageTypeClosed)})
}

func parsePositiveInt(value string, fallback int) int {
	parsed, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || parsed <= 0 {
		return fallback
	}
	return parsed
}

func normalizeTerminalCols(cols int) int {
	if cols <= 0 {
		return 80
	}
	return cols
}

func normalizeTerminalRows(rows int) int {
	if rows <= 0 {
		return 24
	}
	return rows
}

func firstString(values []string) string {
	if len(values) == 0 {
		return ""
	}
	return values[0]
}

func serverDisplayName(server DesktopServer) string {
	if strings.TrimSpace(server.Name) != "" {
		return server.Name
	}
	return fmt.Sprintf("%s@%s:%d", server.Username, server.Host, server.Port)
}

func maxInt(a int, b int) int {
	if a > b {
		return a
	}
	return b
}
