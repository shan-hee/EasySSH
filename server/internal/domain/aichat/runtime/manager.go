package runtime

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/easyssh/server/internal/domain/aichat/provider"
	"github.com/easyssh/server/internal/domain/aichat/registry"
	"github.com/easyssh/shared/aichatui"
	"github.com/easyssh/shared/protocol"
)

var (
	ErrSessionNotFound                = errors.New("ai session not found")
	ErrSessionClosed                  = errors.New("ai session already closed")
	ErrSessionBusy                    = errors.New("ai session is busy")
	ErrMessageNotFound                = errors.New("ai message not found")
	ErrMessageNotEditable             = errors.New("ai message cannot be edited")
	ErrMessageNotDeletable            = errors.New("ai message cannot be deleted")
	ErrTaskNotFound                   = errors.New("ai task not found")
	ErrTaskConfirmationNotPending     = errors.New("ai task is not awaiting confirmation")
	ErrInvalidDecision                = errors.New("invalid confirmation decision")
	ErrEmptyMessageContent            = errors.New("message content cannot be empty")
	ErrSessionHasPendingConfirmations = errors.New("session has pending confirmations")
)

const (
	defaultCleanupInterval = 5 * time.Minute
)

type ConfigResolver interface {
	Resolve(ctx context.Context) (provider.Config, error)
}

type TurnRunner interface {
	StreamTurn(ctx context.Context, config provider.Config, req provider.TurnRequest, onEvent func(provider.Event) error) (provider.TurnResult, error)
}

type Manager struct {
	serverReferenceResolver func(context.Context, []aichatui.ServerReference) ([]aichatui.ServerReference, error)
	opsContextResolver      func(context.Context, string) (string, error)
	instructionsSource      func(context.Context, string) (Instructions, error)
	compactionSettings      func(context.Context) (CompactionSettings, error)
	resolver                ConfigResolver
	factory                 TurnRunner
	registry                *registry.ToolRegistry
	store                   SessionStore
	ttl                     time.Duration
	cleanupGap              time.Duration

	mu             sync.RWMutex
	sessions       map[string]*session
	stopping       bool
	requests       int
	activeRuns     int
	operations     sync.WaitGroup
	maintenance    sync.WaitGroup
	lifetime       context.Context
	cancelLifetime context.CancelFunc
	stopOnce       sync.Once
	stopped        chan struct{}
	stopErr        error
}

type session struct {
	persistMu       sync.Mutex
	storageErr      error
	saving          bool
	reasoningEffort string
	id              string
	actor           protocol.Actor
	model           string
	title           string
	permissionMode  string
	scope           SessionScope
	status          SessionStatus
	createdAt       time.Time
	updatedAt       time.Time

	messages       []provider.Message
	messageViews   []MessageView
	pendingContext string
	// contextSummary replaces the first contextSummaryTurns user turns in model
	// requests; lastInputTokens is the provider's count for the latest request.
	contextSummary      string
	contextSummaryTurns int
	lastInputTokens     int
	tasks               map[string]*taskState
	taskOrder           []string

	subscribers map[string]chan Event

	processing         bool
	currentRun         context.CancelFunc
	currentRunID       string
	streamingMessageID string
	toolRunCtx         context.Context
	toolRunCancel      context.CancelFunc
	toolRunID          string
	activeToolRuns     int
	closed             bool
	halted             bool
}

type taskState struct {
	execution *ExecutionOrigin
	spec      registry.ToolSpec
	toolCall  registry.ToolCall
	view      TaskView
}

func NewManager(resolver ConfigResolver, factory TurnRunner, toolRegistry *registry.ToolRegistry, ttl time.Duration) *Manager {
	if ttl <= 0 {
		ttl = 30 * time.Minute
	}
	if factory == nil {
		factory = provider.NewFactory()
	}
	if toolRegistry == nil {
		toolRegistry = registry.NewToolRegistry(nil)
	}

	lifetime, cancelLifetime := context.WithCancel(context.Background())
	manager := &Manager{
		lifetime: lifetime, cancelLifetime: cancelLifetime, stopped: make(chan struct{}),
		resolver:   resolver,
		factory:    factory,
		registry:   toolRegistry,
		ttl:        ttl,
		cleanupGap: defaultCleanupInterval,
		sessions:   make(map[string]*session),
	}

	manager.maintenance.Add(1)
	go func() { defer manager.maintenance.Done(); manager.cleanupLoop() }()
	return manager
}

func (m *Manager) SetSessionStore(store SessionStore) {
	m.store = store
}

func (m *Manager) getSessionByID(sessionID string) (*session, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	s, ok := m.sessions[sessionID]
	return s, ok
}

func coalesce(value string, fallback string) string {
	if strings.TrimSpace(value) != "" {
		return value
	}
	return fallback
}
