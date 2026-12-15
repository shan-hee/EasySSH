package runtime

import (
	"context"
	"strings"
	"time"

	"github.com/easyssh/server/internal/domain/aichat/provider"
	"github.com/easyssh/shared/aichatui"
	"github.com/easyssh/shared/aipermission"
	"github.com/google/uuid"
)

func (m *Manager) SendUserMessage(ctx context.Context, sessionID string, content string) error {
	return m.SendUserMessageWithOptions(ctx, sessionID, SendUserMessageInput{Content: content})
}

func (m *Manager) SendUserMessageWithOptions(ctx context.Context, sessionID string, input SendUserMessageInput) error {
	if err := m.beginOperation(); err != nil {
		return err
	}
	defer m.endOperation()
	content := strings.TrimSpace(input.Content)
	if content == "" && len(input.Attachments) == 0 {
		return ErrEmptyMessageContent
	}
	if err := provider.ValidateAttachments(input.Attachments); err != nil {
		return err
	}
	model := strings.TrimSpace(input.Model)
	contextText := strings.TrimSpace(input.Context)
	permissionMode := strings.TrimSpace(input.PermissionMode)
	scope := aipermission.NormalizeScope(input.Scope)

	refs, err := m.resolveServerReferences(ctx, input.ServerReferences)
	if err != nil {
		return err
	}

	s, err := m.getOrRestoreSession(ctx, sessionID)
	if err != nil {
		return err
	}

	m.mu.Lock()
	if s.storageErr != nil {
		err := s.storageErr
		m.mu.Unlock()
		return err
	}
	if s.closed {
		m.mu.Unlock()
		return ErrSessionClosed
	}
	if s.processing {
		m.mu.Unlock()
		return ErrSessionBusy
	}
	if s.hasPendingConfirmation() {
		m.mu.Unlock()
		return ErrSessionHasPendingConfirmations
	}

	proposed := append([]provider.Message(nil), s.messages...)
	proposed = append(proposed, provider.Message{Role: "user", Content: aichatui.ContentWithServerReferences(content, refs), Attachments: input.Attachments})
	visible := append([]MessageView(nil), s.messageViews...)
	visible = append(visible, MessageView{ID: input.MessageID, Role: "user", Content: content, ServerReferences: refs, Attachments: aichatui.AttachmentViews(input.Attachments)})
	if err := m.validateHistoryAdmissionLocked(s, proposed, visible, false, input); err != nil {
		m.mu.Unlock()
		return err
	}

	now := time.Now()
	if err := m.reserveRunsLocked(1); err != nil {
		m.mu.Unlock()
		return err
	}
	runID := uuid.NewString()
	messageID := strings.TrimSpace(input.MessageID)
	if messageID == "" {
		messageID = uuid.NewString()
	}
	if model != "" {
		s.model = model
	}
	if permissionMode != "" {
		s.permissionMode = normalizePermissionMode(permissionMode)
	}
	if strings.EqualFold(input.Scope.Kind, "global") {
		s.scope = SessionScope{}
	} else if scope.Kind != "" {
		s.scope = scope
	}
	s.messages = append(s.messages, provider.Message{
		Role:        "user",
		Content:     aichatui.ContentWithServerReferences(content, refs),
		Attachments: append([]provider.Attachment(nil), input.Attachments...),
	})
	s.messageViews = append(s.messageViews, MessageView{
		ID:               messageID,
		ExternalContent:  contextText != "",
		Role:             "user",
		Content:          content,
		Attachments:      aichatui.AttachmentViews(input.Attachments),
		ServerReferences: refs,
		CreatedAt:        now,
	})
	s.reasoningEffort = input.ReasoningEffort
	s.pendingContext = contextText
	s.status = SessionStatusRunning
	s.processing = true
	s.currentRunID = runID
	s.halted = false
	s.updatedAt = now
	view := m.snapshotSessionLocked(s)
	snapshot := m.snapshotForPersistenceLocked(s)
	m.mu.Unlock()

	if err := m.saveSnapshot(ctx, snapshot); err != nil {
		m.stopUndispatchedRun(s, runID)
		m.finishRun()
		return err
	}
	m.emitEvent(s, Event{
		ID:        uuid.NewString(),
		Type:      EventSessionUpdated,
		SessionID: s.id,
		CreatedAt: now,
		Session:   &view,
	})
	go func() { defer m.finishRun(); m.runSession(context.WithoutCancel(ctx), sessionID, runID) }()
	return nil
}

func (m *Manager) RegenerateAfterUserMessage(ctx context.Context, sessionID, messageID string, input SendUserMessageInput) error {
	if err := m.beginOperation(); err != nil {
		return err
	}
	defer m.endOperation()
	messageID = strings.TrimSpace(messageID)
	if messageID == "" {
		return ErrMessageNotFound
	}

	model := strings.TrimSpace(input.Model)
	contextText := strings.TrimSpace(input.Context)
	permissionMode := strings.TrimSpace(input.PermissionMode)
	scope := aipermission.NormalizeScope(input.Scope)

	s, err := m.getOrRestoreSession(ctx, sessionID)
	if err != nil {
		return err
	}

	m.mu.Lock()
	if s.storageErr != nil {
		err := s.storageErr
		m.mu.Unlock()
		return err
	}
	if s.closed {
		m.mu.Unlock()
		return ErrSessionClosed
	}
	if s.processing {
		m.mu.Unlock()
		return ErrSessionBusy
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
		return ErrMessageNotFound
	}
	if s.messageViews[messageIndex].Role != "user" {
		m.mu.Unlock()
		return ErrMessageNotEditable
	}

	if err := m.validateHistoryAdmissionLocked(s, s.historyThroughUser(messageIndex+1, nil), s.messageViews[:messageIndex+1], true, input); err != nil {
		m.mu.Unlock()
		return err
	}

	if err := m.reserveRunsLocked(1); err != nil {
		m.mu.Unlock()
		return err
	}
	runID := uuid.NewString()
	if model != "" {
		s.model = model
	}
	if permissionMode != "" {
		s.permissionMode = normalizePermissionMode(permissionMode)
	}
	if strings.EqualFold(input.Scope.Kind, "global") {
		s.scope = SessionScope{}
	} else if scope.Kind != "" {
		s.scope = scope
	}
	s.truncateAfterMessageIndex(messageIndex + 1)
	s.messageViews[messageIndex].ExternalContent = s.messageViews[messageIndex].ExternalContent || contextText != ""
	s.reasoningEffort = input.ReasoningEffort
	s.pendingContext = contextText
	s.status = SessionStatusRunning
	s.processing = true
	s.currentRunID = runID
	s.halted = false
	s.updatedAt = time.Now()
	snapshot := m.snapshotForPersistenceLocked(s)
	m.mu.Unlock()

	if err := m.saveSnapshot(ctx, snapshot); err != nil {
		m.stopUndispatchedRun(s, runID)
		m.finishRun()
		return err
	}
	go func() { defer m.finishRun(); m.runSession(context.WithoutCancel(ctx), sessionID, runID) }()
	return nil
}
