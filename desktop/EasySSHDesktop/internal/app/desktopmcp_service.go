package app

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

type DesktopMCPSettings struct {
	Enabled   bool `json:"enabled"`
	AutoStart bool `json:"auto_start_on_agent_call"`
	Minimized bool `json:"auto_start_minimized_to_tray"`
}

type DesktopMCPStatus struct {
	Settings          DesktopMCPSettings `json:"settings"`
	State             string             `json:"state"`
	Transport         string             `json:"transport"`
	ExecutablePath    string             `json:"executable_path"`
	ActiveConnections int                `json:"active_connections"`
	ActiveClients     int                `json:"active_clients"`
	PendingApprovals  int                `json:"pending_approvals"`
	StartedAt         string             `json:"started_at,omitempty"`
	ErrorMessage      string             `json:"error_message,omitempty"`
}

type DesktopMCPService struct {
	db               *sql.DB
	servers          *DesktopServerService
	scripts          *DesktopScriptService
	tools            *desktopRemoteTools
	window           *application.WebviewWindow
	show             func()
	mu               sync.Mutex
	configMu         sync.Mutex
	settings         DesktopMCPSettings
	listener         net.Listener
	stopped          bool
	started, problem string
	cancel           context.CancelFunc
	wg               sync.WaitGroup
	sessions         map[string]*mcpSession
	pending          map[string]*mcpPending
	jobs             map[string]mcpJob
}

type mcpSession struct {
	id     string
	client DesktopMCPClient
	cancel context.CancelFunc
	grants map[mcpGrant]bool
}

type mcpJob struct {
	clientID string
	cancel   context.CancelFunc
}

func newDesktopMCPService(db *sql.DB, servers *DesktopServerService, scripts *DesktopScriptService, tools *desktopRemoteTools, show func()) *DesktopMCPService {
	return &DesktopMCPService{db: db, servers: servers, scripts: scripts, tools: tools, show: show,
		sessions: map[string]*mcpSession{}, pending: map[string]*mcpPending{}, jobs: map[string]mcpJob{}}
}

func (s *DesktopMCPService) ServiceName() string { return "DesktopMCPService" }
func (s *DesktopMCPService) emit(event string, data any) {
	if s.window != nil {
		s.window.EmitEvent("desktop:mcp:"+event, data)
	}
}

func (s *DesktopMCPService) changed() { s.emit("clients-changed", nil) }
func mcpSettingsPath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "EasySSH", "mcp.json"), nil
}

// The stdio launcher can read these non-secret flags without opening SQLite.
func readMCPSettings() (DesktopMCPSettings, error) {
	var settings DesktopMCPSettings
	path, err := mcpSettingsPath()
	if err != nil {
		return settings, err
	}
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return DesktopMCPSettings{AutoStart: true, Minimized: true}, nil
	}
	if err != nil {
		return settings, err
	}
	if err = json.Unmarshal(b, &settings); err != nil {
		return DesktopMCPSettings{}, err
	}
	return settings, nil
}

func (s *DesktopMCPService) ServiceStartup(_ context.Context, _ application.ServiceOptions) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	var err error
	s.settings, err = readMCPSettings()
	if err != nil {
		s.problem = err.Error()
		return nil
	}
	s.startLocked()
	return nil
}

func (s *DesktopMCPService) ServiceShutdown() error {
	s.mu.Lock()
	s.stopped = true
	s.stopLocked()
	s.mu.Unlock()
	s.wg.Wait()
	return nil
}

func (s *DesktopMCPService) statusLocked() DesktopMCPStatus {
	path, _ := os.Executable()
	status := DesktopMCPStatus{Settings: s.settings, State: "stopped", Transport: "stdio", ExecutablePath: path, ActiveConnections: len(s.sessions), PendingApprovals: len(s.pending), StartedAt: s.started, ErrorMessage: s.problem}
	if s.problem != "" {
		status.State = "error"
	} else if s.listener != nil {
		status.State = "running"
	}
	clients := map[string]bool{}
	for _, v := range s.sessions {
		clients[v.client.ID] = true
	}
	status.ActiveClients = len(clients)
	return status
}

func (s *DesktopMCPService) GetStatus() DesktopMCPStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.statusLocked()
}

func (s *DesktopMCPService) UpdateSettings(settings DesktopMCPSettings) (DesktopMCPStatus, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	path, err := mcpSettingsPath()
	if err != nil {
		return s.statusLocked(), err
	}
	if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return s.statusLocked(), err
	}
	err = writeDesktopLocalAtomic(context.Background(), path, func(f *os.File) error { return json.NewEncoder(f).Encode(settings) })
	if err != nil {
		return s.statusLocked(), err
	}
	s.settings = settings
	if !settings.Enabled {
		s.stopLocked()
	} else if s.listener == nil {
		s.startLocked()
	}
	status := s.statusLocked()
	s.emit("status-changed", status)
	return status, nil
}

func (s *DesktopMCPService) RestartService() DesktopMCPStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stopLocked()
	s.startLocked()
	status := s.statusLocked()
	s.emit("status-changed", status)
	return status
}

func (s *DesktopMCPService) invalidateLocked(id string) {
	for key, sess := range s.sessions {
		if id == "" || sess.client.ID == id {
			delete(s.sessions, key)
			sess.cancel()
		}
	}
	for _, job := range s.jobs {
		if id == "" || job.clientID == id {
			job.cancel()
		}
	}
}

func (s *DesktopMCPService) stopLocked() {
	if s.cancel != nil {
		s.cancel()
		s.cancel = nil
	}
	if s.listener != nil {
		_ = s.listener.Close()
		s.listener = nil
	}
	s.invalidateLocked("")
	s.started = ""
	s.problem = ""
	s.changed()
}

func (s *DesktopMCPService) startLocked() {
	if s.stopped || !s.settings.Enabled {
		return
	}
	specs, err := mcpToolSpecs()
	if err != nil {
		s.problem = err.Error()
		return
	}
	l, err := listenMCP()
	if err != nil {
		s.problem = err.Error()
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	s.listener = l
	s.cancel = cancel
	s.started = desktopTaskNow()
	s.problem = ""
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		if !waitForDesktopActivation(ctx) {
			return
		}
		slots := make(chan struct{}, 64)
		for {
			conn, err := l.Accept()
			if err != nil {
				s.mu.Lock()
				if s.listener == l {
					s.stopLocked()
					s.problem = err.Error()
					s.emit("status-changed", s.statusLocked())
				}
				s.mu.Unlock()
				return
			}
			select {
			case slots <- struct{}{}:
				s.wg.Add(1)
				go func() {
					defer s.wg.Done()
					defer func() { <-slots }()
					s.serveMCP(ctx, conn, specs)
				}()
			default:
				_ = conn.Close()
			}
		}
	}()
}

func (s *DesktopMCPService) authorizedLocked(sess *mcpSession) bool {
	return !s.stopped && s.sessions[sess.id] == sess && sess.client.state() == "idle"
}

func (s *DesktopMCPService) checkSession(sess *mcpSession) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.authorizedLocked(sess) {
		return errMCPAccess
	}
	_, err := s.db.Exec("UPDATE desktop_mcp_clients SET last_used_at=? WHERE id=?", desktopTaskNow(), sess.client.ID)
	return err
}

func mcpDeadline(parent context.Context, c DesktopMCPClient) (context.Context, context.CancelFunc) {
	if c.ExpiresAt != "" {
		t, _ := time.Parse(time.RFC3339Nano, c.ExpiresAt)
		return context.WithDeadline(parent, t)
	}
	return context.WithCancel(parent)
}
