package runtime

import (
	"context"
	"errors"
	"time"

	"github.com/easyssh/server/internal/domain/aichat/provider"
	"github.com/google/uuid"
)

func (m *Manager) finalizeAssistantTurn(s *session, messageID string, result provider.TurnResult) bool {
	m.mu.Lock()
	if s.streamingMessageID != messageID {
		m.mu.Unlock()
		return false
	}
	s.streamingMessageID = ""
	// Tool-only responses still consume tokens and have their own request IDs.
	// Keep one record per response; UI rendering already skips empty text parts.
	s.upsertAssistantMessage(messageID, result.Content, result.Reasoning, result.Usage, result.Metadata)
	s.messages = append(s.messages, provider.Message{
		Role:      "assistant",
		Content:   result.Content,
		ToolCalls: result.ToolCalls,
	})
	s.updatedAt = time.Now()
	content := result.Content
	snapshot := m.snapshotForPersistenceLocked(s)
	m.mu.Unlock()

	if err := m.saveSnapshot(context.Background(), snapshot); err != nil {
		return false
	}
	m.emitEvent(s, Event{
		ID:        uuid.NewString(),
		Type:      EventAssistantCompleted,
		SessionID: s.id,
		CreatedAt: time.Now(),
		Assistant: &AssistantEventData{
			MessageID: messageID,
			Content:   content,
			Reasoning: result.Reasoning,
			Usage:     &result.Usage,
			Metadata:  &result.Metadata,
		},
		UIMessage: m.uiMessageForAssistantMessage(s, messageID),
	})
	return true
}

func (m *Manager) appendAssistantDelta(s *session, messageID, delta string) {
	m.mu.Lock()
	if s.streamingMessageID != messageID {
		m.mu.Unlock()
		return
	}
	s.appendAssistantDelta(messageID, delta)
	s.updatedAt = time.Now()
	m.mu.Unlock()
}

func (m *Manager) appendAssistantReasoningDelta(s *session, messageID, delta string) {
	m.mu.Lock()
	if s.streamingMessageID != messageID {
		m.mu.Unlock()
		return
	}
	s.appendAssistantReasoningDelta(messageID, delta)
	s.updatedAt = time.Now()
	m.mu.Unlock()
}

func (m *Manager) completeTurn(s *session, closed bool, runID string) {
	m.mu.Lock()
	if s.closed || s.currentRunID != runID {
		m.mu.Unlock()
		return
	}
	if s.streamingMessageID != "" || s.halted {
		s.markRunStopped(time.Now())
	}
	if closed {
		s.status = SessionStatusClosed
	} else {
		s.status = SessionStatusIdle
	}
	s.processing = false
	s.currentRun = nil
	s.currentRunID = ""
	s.pendingContext = ""
	s.updatedAt = time.Now()
	view := m.snapshotSessionLocked(s)
	snapshot := m.snapshotForPersistenceLocked(s)
	m.mu.Unlock()

	m.saveSnapshot(context.Background(), snapshot)
	m.emitEvent(s, Event{
		ID:        uuid.NewString(),
		Type:      EventSessionCompleted,
		SessionID: s.id,
		CreatedAt: time.Now(),
		Session:   &view,
	})
}

func (m *Manager) failSessionTurn(s *session, code, message string, runID string) {
	m.mu.Lock()
	if s.closed || s.currentRunID != runID {
		m.mu.Unlock()
		return
	}
	s.pendingContext = ""
	m.mu.Unlock()

	m.emitEvent(s, Event{
		ID:        uuid.NewString(),
		Type:      EventError,
		SessionID: s.id,
		CreatedAt: time.Now(),
		Error: &ErrorView{
			Code:    code,
			Message: message,
		},
	})
	m.completeTurn(s, false, runID)
}

func (m *Manager) failSessionTurnWithError(s *session, err error, runID string) {
	var providerErr *provider.ProviderError
	if !errors.As(err, &providerErr) {
		m.failSessionTurn(s, "provider_error", err.Error(), runID)
		return
	}

	m.mu.Lock()
	if s.closed || s.currentRunID != runID {
		m.mu.Unlock()
		return
	}
	s.pendingContext = ""
	var cancelled []TaskView
	if providerErr.Code == "ai_history_limit" {
		s.halted = true
		cancelled = m.cancelActiveTasksLocked(s, time.Now())
	}
	m.mu.Unlock()
	for _, task := range cancelled {
		m.emitTaskEvent(s, EventTaskUpdated, task)
	}
	m.emitEvent(s, Event{
		ID: uuid.NewString(), Type: EventError, SessionID: s.id, CreatedAt: time.Now(),
		Error: &ErrorView{
			Code: providerErr.Code, Message: providerErr.Message, Provider: providerErr.Provider,
			StatusCode: providerErr.StatusCode, RequestID: providerErr.RequestID, Retryable: providerErr.Retryable,
		},
	})
	m.completeTurn(s, false, runID)
}
