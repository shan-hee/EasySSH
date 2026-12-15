package app

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/easyssh/shared/aichatui"
	"github.com/easyssh/shared/aipermission"
)

func (s *DesktopAIService) UpdateMessage(input DesktopAIUpdateMessageInput) (DesktopAICreateSessionResponse, error) {
	desktopAISyncMu.RLock()
	defer desktopAISyncMu.RUnlock()
	s.sessionMu.Lock()
	defer s.sessionMu.Unlock()
	sessionID := strings.TrimSpace(input.SessionID)
	messageID := strings.TrimSpace(input.MessageID)
	content := strings.TrimSpace(input.Content)
	if sessionID == "" || messageID == "" {
		return DesktopAICreateSessionResponse{}, errors.New("AI session id and message id are required")
	}
	if content == "" {
		return DesktopAICreateSessionResponse{}, errors.New("AI message content is required")
	}

	refs, err := s.resolveServerReferences(context.Background(), input.ServerReferences)
	if err != nil {
		return DesktopAICreateSessionResponse{}, err
	}

	if s.hasActiveAIRequest(sessionID) {
		return DesktopAICreateSessionResponse{}, errors.New("AI session is busy")
	}
	record, err := s.loadIdleAISession(sessionID)
	if err != nil {
		return DesktopAICreateSessionResponse{}, err
	}
	if record.Status == DesktopAISessionRunning {
		return DesktopAICreateSessionResponse{}, errors.New("AI session is busy")
	}
	if desktopAIHasPendingConfirmation(record.Tasks) {
		return DesktopAICreateSessionResponse{}, errors.New("AI session has pending confirmations")
	}

	messageIndex := -1
	for index, message := range record.Messages {
		if message.ID == messageID {
			messageIndex = index
			break
		}
	}
	if messageIndex < 0 {
		return DesktopAICreateSessionResponse{}, errors.New("AI message not found")
	}
	if record.Messages[messageIndex].Role != "user" {
		return DesktopAICreateSessionResponse{}, errors.New("AI message cannot be edited")
	}

	record.Messages[messageIndex].Content = content
	record.Messages[messageIndex].ServerReferences = refs
	record.Messages = truncateDesktopAIMessages(record.Messages, messageIndex+1)
	record.Tasks = truncateDesktopAITasks(record.Tasks, record.Messages)
	record.Status = DesktopAISessionIdle
	record.UpdatedAt = time.Now().UTC().Format(desktopAITimeLayout)
	if !record.CustomTitle {
		record.Title = defaultDesktopAISessionTitle(record.Messages)
	}
	if err := validateDesktopAIContext(record, ""); err != nil {
		return DesktopAICreateSessionResponse{}, err
	}
	if err := s.saveSession(record); err != nil {
		return DesktopAICreateSessionResponse{}, err
	}
	s.emitAISessionSnapshot(record)

	view := record.toView()
	return DesktopAICreateSessionResponse{
		SessionID:        view.ID,
		Session:          view,
		DefaultTransport: view.DefaultTransport,
	}, nil
}

func (s *DesktopAIService) RegenerateMessage(ctx context.Context, input DesktopAIRegenerateMessageInput) (DesktopAICreateSessionResponse, error) {
	desktopAISyncMu.RLock()
	defer desktopAISyncMu.RUnlock()
	sessionID := strings.TrimSpace(input.SessionID)
	s.sessionMu.Lock()
	if _, err := s.loadIdleAISession(sessionID); err != nil {
		s.sessionMu.Unlock()
		return DesktopAICreateSessionResponse{}, err
	}
	requestContext, request, beginErr := s.beginAIRequest(ctx, sessionID)
	s.sessionMu.Unlock()
	if beginErr != nil {
		return DesktopAICreateSessionResponse{}, beginErr
	}
	defer s.finishAIRequest(sessionID, request)
	messageID := strings.TrimSpace(input.MessageID)
	if sessionID == "" || messageID == "" {
		return DesktopAICreateSessionResponse{}, errors.New("AI session id and message id are required")
	}

	record, err := s.loadSession(sessionID)
	if err != nil {
		return DesktopAICreateSessionResponse{}, err
	}
	if desktopAIHasPendingConfirmation(record.Tasks) {
		return DesktopAICreateSessionResponse{}, errors.New("AI session has pending confirmations")
	}

	messageIndex := -1
	for index, message := range record.Messages {
		if message.ID == messageID {
			messageIndex = index
			break
		}
	}
	if messageIndex < 0 {
		return DesktopAICreateSessionResponse{}, errors.New("AI message not found")
	}
	if record.Messages[messageIndex].Role != "user" {
		return DesktopAICreateSessionResponse{}, errors.New("AI message cannot be regenerated")
	}

	config, err := s.loadSessionConfig(record.ID)
	if err != nil {
		return DesktopAICreateSessionResponse{}, err
	}
	model := strings.TrimSpace(input.Model)
	if model == "" {
		model = record.Model
	}
	if model == "" {
		models := config.Models
		if len(models) > 0 {
			model = models[0]
		}
	}
	if model == "" {
		return DesktopAICreateSessionResponse{}, errors.New("AI model is required")
	}
	if !config.Enabled || strings.TrimSpace(config.APIKey) == "" {
		return DesktopAICreateSessionResponse{}, errors.New("AI API key is required")
	}

	now := time.Now().UTC().Format(desktopAITimeLayout)
	record.Model = model
	if input.PermissionMode != "" {
		record.PermissionMode = normalizeDesktopAIPermission(input.PermissionMode)
	}
	if input.Scope != nil {
		if strings.EqualFold(strings.TrimSpace(input.Scope.Kind), "global") {
			record.Scope = nil
		} else if scope := desktopAIScopeFromShared(aipermission.NormalizeScopePointer(desktopAISharedScope(input.Scope))); scope != nil {
			record.Scope = scope
		}
	}
	record.Messages = truncateDesktopAIMessages(record.Messages, messageIndex+1)
	record.Tasks = truncateDesktopAITasks(record.Tasks, record.Messages)
	record.Status = DesktopAISessionRunning
	record.UpdatedAt = now
	if !record.CustomTitle {
		record.Title = defaultDesktopAISessionTitle(record.Messages)
	}

	if err := validateDesktopAIContext(record, input.Context); err != nil {
		return DesktopAICreateSessionResponse{}, err
	}
	return s.completeDesktopAITurnWithContext(requestContext, record, config, input.Context, model, input.ReasoningEffort)
}

func (s *DesktopAIService) DeleteMessage(sessionID string, messageID string) (DesktopAICreateSessionResponse, error) {
	desktopAISyncMu.RLock()
	defer desktopAISyncMu.RUnlock()
	s.sessionMu.Lock()
	defer s.sessionMu.Unlock()
	sessionID = strings.TrimSpace(sessionID)
	messageID = strings.TrimSpace(messageID)
	if sessionID == "" || messageID == "" {
		return DesktopAICreateSessionResponse{}, errors.New("AI session id and message id are required")
	}

	if s.hasActiveAIRequest(sessionID) {
		return DesktopAICreateSessionResponse{}, errors.New("AI session is busy")
	}
	record, err := s.loadIdleAISession(sessionID)
	if err != nil {
		return DesktopAICreateSessionResponse{}, err
	}
	if record.Status == DesktopAISessionRunning {
		return DesktopAICreateSessionResponse{}, errors.New("AI session is busy")
	}
	if desktopAIHasPendingConfirmation(record.Tasks) {
		return DesktopAICreateSessionResponse{}, errors.New("AI session has pending confirmations")
	}

	messageIndex := -1
	for index, message := range record.Messages {
		if message.ID == messageID {
			messageIndex = index
			break
		}
	}
	if messageIndex < 0 {
		return DesktopAICreateSessionResponse{}, errors.New("AI message not found")
	}
	if record.Messages[messageIndex].Role == "assistant" && record.Messages[messageIndex].StoppedAt != "" {
		for messageIndex > 0 && record.Messages[messageIndex-1].Role != "user" {
			messageIndex--
		}
	} else if record.Messages[messageIndex].Role != "user" {
		return DesktopAICreateSessionResponse{}, errors.New("AI message cannot be deleted")
	}

	record.Messages = truncateDesktopAIMessages(record.Messages, messageIndex)
	record.Tasks = truncateDesktopAITasks(record.Tasks, record.Messages)
	record.Status = DesktopAISessionIdle
	record.UpdatedAt = time.Now().UTC().Format(desktopAITimeLayout)
	if !record.CustomTitle {
		record.Title = defaultDesktopAISessionTitle(record.Messages)
	}
	if err := s.saveSession(record); err != nil {
		return DesktopAICreateSessionResponse{}, err
	}
	s.emitAISessionSnapshot(record)

	view := record.toView()
	return DesktopAICreateSessionResponse{
		SessionID:        view.ID,
		Session:          view,
		DefaultTransport: view.DefaultTransport,
	}, nil
}

func defaultDesktopAISessionTitle(messages []DesktopAIMessageView) string {
	for _, message := range messages {
		if message.Role == "user" && strings.TrimSpace(message.Content) != "" {
			return aichatui.SessionTitleFromContent(message.Content)
		}
	}
	return ""
}

func truncateDesktopAIMessages(messages []DesktopAIMessageView, end int) []DesktopAIMessageView {
	if end < 0 {
		end = 0
	}
	if end > len(messages) {
		end = len(messages)
	}
	return append([]DesktopAIMessageView(nil), messages[:end]...)
}

func truncateDesktopAITasks(tasks []DesktopAITaskView, messages []DesktopAIMessageView) []DesktopAITaskView {
	if len(tasks) == 0 {
		return []DesktopAITaskView{}
	}

	keepMessageIDs := make(map[string]struct{}, len(messages))
	for _, message := range messages {
		keepMessageIDs[message.ID] = struct{}{}
	}

	result := make([]DesktopAITaskView, 0, len(tasks))
	for _, task := range tasks {
		if _, ok := keepMessageIDs[task.AssistantMessageID]; ok {
			result = append(result, task)
		}
	}
	return result
}
