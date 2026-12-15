package app

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/easyssh/shared/aipermission"
	"github.com/easyssh/shared/aiprovider"
	"github.com/easyssh/shared/aiwire"
	"github.com/easyssh/shared/protocol"
)

func (s *DesktopAIService) SendMessage(ctx context.Context, input DesktopAISendMessageInput) (DesktopAICreateSessionResponse, error) {
	messageID := strings.TrimSpace(input.MessageID)
	if messageID == "" {
		return DesktopAICreateSessionResponse{}, errors.New("AI message id is required")
	}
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
	if sessionID == "" {
		return DesktopAICreateSessionResponse{}, errors.New("AI session id is required")
	}

	content := strings.TrimSpace(input.Content)
	if content == "" && len(input.Attachments) == 0 {
		return DesktopAICreateSessionResponse{}, errors.New("AI message content is required")
	}
	providerAttachments := desktopAIProviderAttachments(input.Attachments)
	if err := aiprovider.ValidateAttachments(providerAttachments); err != nil {
		return DesktopAICreateSessionResponse{}, err
	}

	refs, err := s.resolveServerReferences(ctx, input.ServerReferences)
	if err != nil {
		return DesktopAICreateSessionResponse{}, err
	}

	record, err := s.loadSession(sessionID)
	if err != nil {
		return DesktopAICreateSessionResponse{}, err
	}
	if desktopAIHasPendingConfirmation(record.Tasks) {
		return DesktopAICreateSessionResponse{}, errors.New("AI session has pending confirmations")
	}
	for _, message := range record.Messages {
		if message.ID == messageID {
			return DesktopAICreateSessionResponse{}, errors.New("AI message id already exists")
		}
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
	record.PermissionMode = normalizeDesktopAIPermission(input.PermissionMode)
	if input.Scope != nil {
		if strings.EqualFold(strings.TrimSpace(input.Scope.Kind), "global") {
			record.Scope = nil
		} else if scope := desktopAIScopeFromShared(aipermission.NormalizeScopePointer(desktopAISharedScope(input.Scope))); scope != nil {
			record.Scope = scope
		}
	}
	record.Status = DesktopAISessionRunning
	record.UpdatedAt = now
	userMessage := DesktopAIMessageView{
		// Keep the optimistic UI message identity when committed history replaces it.
		ID: messageID, Role: "user", Content: content, ServerReferences: refs,
		Attachments: append([]DesktopAIImageAttachment(nil), input.Attachments...), CreatedAt: now,
	}
	record.Messages = append(record.Messages, userMessage)
	if record.Title == "" {
		record.Title = defaultDesktopAISessionTitle(record.Messages)
	}
	if err := validateDesktopAIContext(record, input.Context); err != nil {
		return DesktopAICreateSessionResponse{}, err
	}
	return s.completeDesktopAITurnWithContext(requestContext, record, config, input.Context, model, input.ReasoningEffort)
}

func (s *DesktopAIService) completeDesktopAITurnWithContext(requestContext context.Context, record desktopAISessionRecord, config desktopAIConfigRecord, contextText string, model string, reasoningEffort string) (DesktopAICreateSessionResponse, error) {
	if err := s.refreshRunServerReferences(requestContext, &record); err != nil {
		return s.failDesktopAITurn(record, err)
	}
	sessionID := record.ID
	if strings.TrimSpace(contextText) != "" {
		for i := len(record.Messages) - 1; i >= 0; i-- {
			if record.Messages[i].Role == "user" {
				record.Messages[i].ExternalContent = true
				break
			}
		}
	}

	if err := s.saveSession(record); err != nil {
		return DesktopAICreateSessionResponse{}, err
	}
	s.emitAISessionSnapshot(record)

	for turn := 0; ; turn++ {
		if turn >= aiprovider.MaxAutomaticTurns {
			return s.failDesktopAITurn(record, aiprovider.NewLimitError("ai_iteration_limit", "连续自动处理已达到 32 轮，本轮已停止；请检查已完成工作后继续。"))
		}
		if err := validateDesktopAIHistoryGrowth(record); err != nil {
			return s.failDesktopAITurn(record, err)
		}
		assistantMessageID := newDesktopAIID("msg")
		assistantStartedAt := time.Now().UTC().Format(desktopAITimeLayout)
		var assistantContentBuilder strings.Builder
		var assistantReasoningBuilder strings.Builder
		textStream := &desktopAITextStream{emit: func(delta protocol.AITextDelta) {
			s.emitAISessionEvent(DesktopAISessionEvent{SessionID: sessionID, Type: "message.delta", Delta: &delta})
		}}
		turnResult, err := s.completeChat(requestContext, config, record, contextText, model, reasoningEffort, func(event aiprovider.Event) error {
			kind, offset := "text", assistantContentBuilder.Len()
			switch event.Type {
			case aiprovider.EventTextDelta:
				assistantContentBuilder.WriteString(event.Delta)
			case aiprovider.EventReasoningDelta:
				kind, offset = "reasoning", assistantReasoningBuilder.Len()
				assistantReasoningBuilder.WriteString(event.Delta)
			default:
				return nil
			}

			for remaining := event.Delta; remaining != ""; {
				delta, tail := aiwire.NextTextChunk(remaining)
				textStream.Push(protocol.AITextDelta{
					MessageID: assistantMessageID, Kind: kind, Offset: offset, NextOffset: offset + len(delta), Text: delta, CreatedAt: parseDesktopAITime(assistantStartedAt),
				})
				offset += len(delta)
				remaining = tail
			}
			return nil
		})
		textStream.Close()
		completedAt := time.Now().UTC().Format(desktopAITimeLayout)
		if err != nil {
			record.Messages = append(record.Messages, DesktopAIMessageView{
				ID: assistantMessageID, Role: "assistant", Content: assistantContentBuilder.String(), ExternalContent: desktopAIHasExternalContent(record),
				Reasoning: assistantReasoningBuilder.String(), CreatedAt: assistantStartedAt, StoppedAt: completedAt,
			})
			if errors.Is(err, context.Canceled) || errors.Is(requestContext.Err(), context.Canceled) {
				record.Status = DesktopAISessionIdle
				record.UpdatedAt = completedAt
				cancelDesktopAIActiveTasks(&record, completedAt)
				if saveErr := s.saveSession(record); saveErr != nil {
					return DesktopAICreateSessionResponse{}, saveErr
				}
				s.emitAISessionSnapshot(record)
				view := record.toView()
				return DesktopAICreateSessionResponse{
					SessionID:        view.ID,
					Session:          view,
					DefaultTransport: view.DefaultTransport,
				}, nil
			}
			return s.failDesktopAITurn(record, err)
		}
		assistantMessage := DesktopAIMessageView{
			ID: assistantMessageID, Role: "assistant", Content: strings.TrimSpace(turnResult.Content), ExternalContent: desktopAIHasExternalContent(record),
			Reasoning: strings.TrimSpace(turnResult.Reasoning), Usage: (*DesktopAIUsage)(&turnResult.Usage),
			ProviderMetadata: (*DesktopAIProviderMetadata)(&turnResult.Metadata), CreatedAt: assistantStartedAt,
		}
		record.Messages = append(record.Messages, assistantMessage)
		record.UpdatedAt = completedAt
		if strings.TrimSpace(turnResult.Content) == "" && len(turnResult.ToolCalls) == 0 {
			return s.failDesktopAITurn(record, errors.New("AI provider returned no text"))
		}

		if len(turnResult.ToolCalls) == 0 {
			record.Status = DesktopAISessionIdle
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

		if record.ExecutionOrigins == nil {
			record.ExecutionOrigins = make(map[string]desktopAIExecutionOrigin)
		}
		tasks, autoTaskIDs, pendingConfirm := s.materializeDesktopAITasks(requestContext, record, assistantMessageID, turnResult.ToolCalls)
		record.Tasks = append(record.Tasks, tasks...)
		if err := validateDesktopAIHistoryGrowth(record); err != nil {
			return s.failDesktopAITurn(record, err)
		}
		record.Status = DesktopAISessionRunning
		if err := s.saveSession(record); err != nil {
			return DesktopAICreateSessionResponse{}, err
		}
		s.emitAITaskSnapshot(record, tasks...)

		for _, taskID := range autoTaskIDs {
			var executeErr error
			record, executeErr = s.executeDesktopAITask(requestContext, record, taskID)
			if executeErr != nil {
				return DesktopAICreateSessionResponse{}, executeErr
			}
			if requestContext.Err() != nil || desktopAITaskUnknown(record.Tasks, taskID) {
				view := record.toView()
				return DesktopAICreateSessionResponse{
					SessionID:        view.ID,
					Session:          view,
					DefaultTransport: view.DefaultTransport,
				}, nil
			}
		}
		if pendingConfirm {
			record.Status = DesktopAISessionWaitingConfirmation
			record.UpdatedAt = time.Now().UTC().Format(desktopAITimeLayout)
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
		contextText = ""
	}
}

func (s *DesktopAIService) failDesktopAITurn(record desktopAISessionRecord, turnErr error) (DesktopAICreateSessionResponse, error) {
	var limit *aiprovider.ProviderError
	if errors.As(turnErr, &limit) && limit.Code == "ai_history_limit" {
		cancelDesktopAIQueuedTasks(&record, time.Now().UTC().Format(desktopAITimeLayout))
	}
	record.Status = DesktopAISessionIdle
	record.UpdatedAt = time.Now().UTC().Format(desktopAITimeLayout)
	if err := s.saveSession(record); err != nil {
		return DesktopAICreateSessionResponse{}, errors.Join(turnErr, err)
	}
	s.emitAISessionSnapshot(record)
	return DesktopAICreateSessionResponse{}, turnErr
}
