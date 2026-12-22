package app

import (
	"context"
	"database/sql"
	"errors"
	_ "modernc.org/sqlite"
	"sync"
	"time"

	"github.com/easyssh/shared/aiprovider"
	"github.com/wailsapp/wails/v3/pkg/application"
)

var desktopAISyncMu sync.RWMutex

type desktopAIActiveRequest struct {
	StorageErr     error // guarded by mu; only lives for the active request
	CommandOutputs map[string]string
	Cancel         context.CancelFunc
	Done           chan struct{}
	finish         sync.Once
}

type DesktopAIService struct {
	shutdownDone   chan struct{}
	shutdownErr    error
	stopping       bool
	closed         bool
	mu             sync.Mutex
	sessionMu      sync.Mutex
	db             *sql.DB
	activeRequests map[string]*desktopAIActiveRequest
	confirmedRuns  map[string]*desktopAIConfirmedToolRun
	desktopRemoteTools
}

type desktopRemoteTools struct {
	serverService  *DesktopServerService
	sftpService    *DesktopSFTPService
	monitorService *DesktopMonitorService
}

func NewDesktopAIService(serverService *DesktopServerService, sftpService *DesktopSFTPService, monitorService *DesktopMonitorService) *DesktopAIService {
	return &DesktopAIService{
		activeRequests:     map[string]*desktopAIActiveRequest{},
		confirmedRuns:      map[string]*desktopAIConfirmedToolRun{},
		desktopRemoteTools: desktopRemoteTools{serverService: serverService, sftpService: sftpService, monitorService: monitorService},
	}
}

func (s *DesktopAIService) ServiceName() string {
	return "DesktopAIService"
}

func (s *DesktopAIService) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	recoveryCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	database, err := s.database()
	if err != nil {
		return err
	}
	if err := cleanupDesktopContent(recoveryCtx, database); err != nil {
		return err
	}
	if err := s.recoverAIExecutionFacts(recoveryCtx); err != nil {
		return err
	}
	if err := s.recoverInterruptedAITasks(recoveryCtx); err != nil {
		return err
	}
	return nil
}

func (s *DesktopAIService) ServiceShutdown() (shutdownErr error) {
	s.mu.Lock()
	if s.shutdownDone != nil {
		done := s.shutdownDone
		s.mu.Unlock()
		<-done
		return s.shutdownErr
	}
	s.shutdownDone = make(chan struct{})
	s.stopping = true
	var completions []*desktopAIActiveRequest
	for _, active := range s.activeRequests {
		active.Cancel()
		completions = append(completions, active)
	}
	s.mu.Unlock()
	defer func() { s.shutdownErr = shutdownErr; close(s.shutdownDone) }()
	s.sessionMu.Lock()
	for _, run := range s.confirmedRuns {
		run.Halted = true
		run.Cancel()
	}
	s.sessionMu.Unlock()
	for _, request := range completions {
		<-request.Done
		shutdownErr = errors.Join(shutdownErr, request.StorageErr)
	}

	// Keep final persistence and database close exclusive with ordinary idle
	// edits, and exclude sync imports until the database has been closed.
	desktopAISyncMu.RLock()
	defer desktopAISyncMu.RUnlock()
	s.sessionMu.Lock()
	defer s.sessionMu.Unlock()
	s.mu.Lock()
	database := s.db
	s.db, s.closed = nil, true
	s.mu.Unlock()
	if database != nil {
		shutdownErr = errors.Join(shutdownErr, database.Close())
	}
	return shutdownErr
}

func (s *DesktopAIService) beginAIRequest(parent context.Context, sessionID string) (context.Context, *desktopAIActiveRequest, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopping || s.closed {
		return nil, nil, errors.New("AI service is stopping")
	}
	if sessionID == "" {
		return nil, nil, errors.New("AI session id is required")
	}
	if s.activeRequests[sessionID] != nil {
		return nil, nil, errors.New("AI session is busy")
	}
	if len(s.activeRequests) >= 128 {
		return nil, nil, errors.New("AI request capacity reached")
	}
	requestContext, cancel := context.WithTimeout(desktopNonNilContext(parent), aiprovider.AutomaticRunTimeout)
	request := &desktopAIActiveRequest{Cancel: cancel, Done: make(chan struct{}), CommandOutputs: map[string]string{}}
	if s.activeRequests == nil {
		s.activeRequests = map[string]*desktopAIActiveRequest{}
	}
	s.activeRequests[sessionID] = request
	return requestContext, request, nil
}

func (s *DesktopAIService) finishAIRequest(sessionID string, request *desktopAIActiveRequest) {
	request.Cancel()
	s.mu.Lock()
	if s.activeRequests[sessionID] == request {
		delete(s.activeRequests, sessionID)
	}
	s.mu.Unlock()
	request.finish.Do(func() { close(request.Done) })
}

func (s *DesktopAIService) cancelAIRequest(sessionID string) bool {
	s.mu.Lock()
	active, ok := s.activeRequests[sessionID]
	s.mu.Unlock()

	if !ok {
		return false
	}
	active.Cancel()
	// The final snapshot owns the partial reply. Wait before loading and saving it again.
	<-active.Done
	return true
}

func (s *DesktopAIService) hasActiveAIRequest(sessionID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, ok := s.activeRequests[sessionID]
	return ok
}
