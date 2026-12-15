package app

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"sync"
	"time"

	"github.com/easyssh/shared/protocol"
	"github.com/wailsapp/wails/v3/pkg/application"
)

const (
	desktopGatewayTerminalInitTimeout = 5 * time.Minute
	desktopGatewayAuthMaxAttempts     = 3
	desktopGatewayWriteTimeout        = 10 * time.Second
)

type DesktopGatewayInfo = protocol.DesktopGatewayInfo

type DesktopGateway struct {
	stopping      bool
	handlers      map[uint64]context.CancelFunc
	handlerID     uint64
	handlerWG     sync.WaitGroup
	serverService *DesktopServerService
	scriptService *DesktopScriptService
	monitor       *DesktopMonitorService
	sftpService   *DesktopSFTPService
	activity      *ActivityLogService

	mu          sync.RWMutex
	server      *http.Server
	httpBaseURL string
	wsBaseURL   string
	token       string
}

func NewDesktopGateway(serverService *DesktopServerService, scriptService *DesktopScriptService, monitor *DesktopMonitorService, sftpService *DesktopSFTPService, activity *ActivityLogService) *DesktopGateway {
	return &DesktopGateway{
		serverService: serverService,
		scriptService: scriptService,
		monitor:       monitor,
		sftpService:   sftpService,
		activity:      activity,
		token:         newDesktopGatewayToken(),
	}
}

func (g *DesktopGateway) ServiceName() string {
	return "DesktopGateway"
}

func (g *DesktopGateway) ServiceStartup(_ context.Context, _ application.ServiceOptions) error {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/terminal", g.trackHandler(g.handleTerminal))
	mux.HandleFunc("/monitor", g.trackHandler(g.handleMonitor))
	mux.HandleFunc("/sftp-auth", g.trackHandler(g.handleSFTPAuth))
	mux.HandleFunc("/sftp/auth", g.trackHandler(g.handleSFTPAuth))
	mux.HandleFunc("/sftp/upload", g.trackHandler(g.handleSFTPUpload))

	server := &http.Server{
		Handler: mux,
	}

	address := listener.Addr().String()
	g.mu.Lock()
	g.server = server
	g.httpBaseURL = "http://" + address
	g.wsBaseURL = "ws://" + address
	g.mu.Unlock()

	go func() {
		if err := server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("desktop gateway failed: %v", err)
		}
	}()

	return nil
}

func (g *DesktopGateway) ServiceShutdown() error {
	g.mu.Lock()
	server := g.server
	g.stopping = true
	cancels := make([]context.CancelFunc, 0, len(g.handlers))
	for _, cancel := range g.handlers {
		cancels = append(cancels, cancel)
	}
	g.server = nil
	g.httpBaseURL = ""
	g.wsBaseURL = ""
	g.mu.Unlock()

	for _, cancel := range cancels {
		cancel()
	}
	var err error
	if server != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		err = server.Shutdown(ctx)
		cancel()
		if err != nil {
			_ = server.Close()
		}
	}
	g.handlerWG.Wait()
	return err
}

func (g *DesktopGateway) Info() DesktopGatewayInfo {
	g.mu.RLock()
	defer g.mu.RUnlock()

	return DesktopGatewayInfo{
		HTTPBaseURL: g.httpBaseURL,
		WSBaseURL:   g.wsBaseURL,
		Token:       g.token,
	}
}

func desktopGatewayTokenMatches(provided, expected string) bool {
	// ConstantTimeCompare considers two empty slices equal; empty tokens must never authenticate.
	return provided != "" && expected != "" && subtle.ConstantTimeCompare([]byte(provided), []byte(expected)) == 1
}

func (g *DesktopGateway) validateRequest(r *http.Request) bool {
	if desktopGatewayTokenMatches(r.URL.Query().Get("ticket"), g.token) {
		return true
	}
	if desktopGatewayTokenMatches(r.URL.Query().Get("token"), g.token) {
		return true
	}
	if desktopGatewayTokenMatches(r.Header.Get("X-EasySSH-Desktop-Gateway-Token"), g.token) {
		return true
	}
	return false
}

func newDesktopGatewayToken() string {
	var bytes [24]byte
	if _, err := rand.Read(bytes[:]); err == nil {
		return hex.EncodeToString(bytes[:])
	}
	return fmt.Sprintf("%d", time.Now().UnixNano())
}
