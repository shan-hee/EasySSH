package runtime

import (
	"context"
	"strings"
	"time"

	"github.com/easyssh/server/internal/domain/aichat/provider"
	"github.com/easyssh/shared/aichatui"
	"github.com/google/uuid"
)

func (m *Manager) UpdateUserMessage(ctx context.Context, sessionID, messageID string, input UpdateMessageInput) (*SessionView, error) {
	if err := m.beginOperation(); err != nil {
		return nil, err
	}
	defer m.endOperation()
	content := strings.TrimSpace(input.Content)
	if content == "" {
		return nil, ErrEmptyMessageContent
	}

	refs, err := m.resolveServerReferences(ctx, input.ServerReferences)
	if err != nil {
		return nil, err
	}

	s, err := m.getOrRestoreSession(ctx, sessionID)
	if err != nil {
		return nil, err
	}

	m.mu.Lock()
	if s.storageErr != nil {
		err := s.storageErr
		m.mu.Unlock()
		return nil, err
	}
	if s.closed {
		m.mu.Unlock()
		return nil, ErrSessionClosed
	}
	if s.processing {
		m.mu.Unlock()
		return nil, ErrSessionBusy
	}

	messageIndex := -1
	for index, message := range s.messageViews {
		if message.ID == messageID {
			messageIndex = index
			break
		}
	}
	if messageIndex < 0 {
		m.mu.Unlock()
		return nil, ErrMessageNotFound
	}
	if s.messageViews[messageIndex].Role != "user" {
		m.mu.Unlock()
		return nil, ErrMessageNotEditable
	}

	replacement := aichatui.ContentWithServerReferences(content, refs)
	proposed := s.historyThroughUser(messageIndex+1, &replacement)
	visible := append([]MessageView(nil), s.messageViews[:messageIndex+1]...)
	visible[messageIndex].Content, visible[messageIndex].ServerReferences = content, refs
	if err := m.validateHistoryAdmissionLocked(s, proposed, visible, true, SendUserMessageInput{}); err != nil {
		m.mu.Unlock()
		return nil, err
	}

	s.messageViews[messageIndex].Content = content
	s.messageViews[messageIndex].ServerReferences = refs
	s.updateProviderMessageContentForVisibleMessage(messageIndex+1, aichatui.ContentWithServerReferences(content, refs))
	s.truncateAfterMessageIndex(messageIndex + 1)
	s.status = SessionStatusIdle
	s.pendingContext = ""
	s.updatedAt = time.Now()
	view := m.snapshotSessionLocked(s)
	snapshot := m.snapshotForPersistenceLocked(s)
	m.mu.Unlock()

	if err := m.saveSnapshot(ctx, snapshot); err != nil {
		return nil, err
	}
	m.emitEvent(s, Event{
		ID:        uuid.NewString(),
		Type:      EventSessionCompleted,
		SessionID: s.id,
		CreatedAt: time.Now(),
		Session:   &view,
	})
	return &view, nil
}

func (m *Manager) DeleteMessage(ctx context.Context, sessionID, messageID string) (*SessionView, error) {
	if err := m.beginOperation(); err != nil {
		return nil, err
	}
	defer m.endOperation()
	s, err := m.getOrRestoreSession(ctx, sessionID)
	if err != nil {
		return nil, err
	}

	m.mu.Lock()
	if s.storageErr != nil {
		err := s.storageErr
		m.mu.Unlock()
		return nil, err
	}
	if s.closed {
		m.mu.Unlock()
		return nil, ErrSessionClosed
	}
	if s.processing {
		m.mu.Unlock()
		return nil, ErrSessionBusy
	}

	messageIndex := -1
	for index, message := range s.messageViews {
		if message.ID == messageID {
			messageIndex = index
			break
		}
	}
	if messageIndex < 0 {
		m.mu.Unlock()
		return nil, ErrMessageNotFound
	}
	if s.messageViews[messageIndex].Role == "assistant" && s.messageViews[messageIndex].StoppedAt != nil {
		for messageIndex > 0 && s.messageViews[messageIndex-1].Role != "user" {
			messageIndex--
		}
	} else if s.messageViews[messageIndex].Role != "user" {
		m.mu.Unlock()
		return nil, ErrMessageNotDeletable
	}

	s.truncateAfterMessageIndex(messageIndex)
	s.status = SessionStatusIdle
	s.pendingContext = ""
	s.updatedAt = time.Now()
	view := m.snapshotSessionLocked(s)
	snapshot := m.snapshotForPersistenceLocked(s)
	m.mu.Unlock()

	if err := m.saveSnapshot(ctx, snapshot); err != nil {
		return nil, err
	}
	m.emitEvent(s, Event{
		ID:        uuid.NewString(),
		Type:      EventSessionCompleted,
		SessionID: s.id,
		CreatedAt: time.Now(),
		Session:   &view,
	})
	return &view, nil
}

func (s *session) truncateAfterMessageIndex(messageIndex int) {
	if messageIndex < 0 {
		messageIndex = 0
	}
	if messageIndex > len(s.messageViews) {
		messageIndex = len(s.messageViews)
	}

	s.truncateProviderMessagesAfterVisibleMessage(messageIndex)
	keepToolCalls := make(map[string]struct{})
	for _, message := range s.messages {
		for _, call := range message.ToolCalls {
			keepToolCalls[call.ID] = struct{}{}
		}
	}

	s.messageViews = append([]MessageView(nil), s.messageViews[:messageIndex]...)
	nextTaskOrder := make([]string, 0, len(s.taskOrder))
	for _, taskID := range s.taskOrder {
		task, ok := s.tasks[taskID]
		if !ok {
			continue
		}
		if _, keep := keepToolCalls[task.toolCall.ID]; keep {
			nextTaskOrder = append(nextTaskOrder, taskID)
			continue
		}
		delete(s.tasks, taskID)
	}
	s.taskOrder = nextTaskOrder
}

func (s *session) updateProviderMessageContentForVisibleMessage(visibleMessageCount int, content string) {
	if visibleMessageCount <= 0 || visibleMessageCount > len(s.messageViews) || s.messageViews[visibleMessageCount-1].Role != "user" {
		return
	}

	userCount := 0
	for _, message := range s.messageViews[:visibleMessageCount] {
		if message.Role == "user" {
			userCount++
		}
	}
	s.invalidateSummaryFrom(userCount)
	seen := 0
	for index := range s.messages {
		if s.messages[index].Role != "user" {
			continue
		}
		seen++
		if seen == userCount {
			s.messages[index].Content = content
			return
		}
	}
}

func (s *session) truncateProviderMessagesAfterVisibleMessage(visibleMessageCount int) {
	if visibleMessageCount < 0 {
		visibleMessageCount = 0
	}
	if visibleMessageCount > len(s.messageViews) {
		visibleMessageCount = len(s.messageViews)
	}
	kept := s.messageViews[:visibleMessageCount]
	userCount := 0
	for _, message := range kept {
		if message.Role == "user" {
			userCount++
		}
	}
	endsAtUser := len(kept) > 0 && kept[len(kept)-1].Role == "user"
	// Keeping a user turn but dropping its replies also changes what was summarized.
	if endsAtUser {
		s.invalidateSummaryFrom(userCount)
	} else {
		s.invalidateSummaryFrom(userCount + 1)
	}
	seen := 0
	end := len(s.messages)
	for index, message := range s.messages {
		if message.Role != "user" {
			continue
		}
		seen++
		if seen > userCount {
			end = index
			break
		}
		if endsAtUser && seen == userCount {
			end = index + 1
			break
		}
	}
	s.messages = append([]provider.Message(nil), s.messages[:end]...)
}
