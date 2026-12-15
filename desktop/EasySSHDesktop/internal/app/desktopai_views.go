package app

import (
	"time"

	"github.com/easyssh/shared/aichatui"
	"github.com/easyssh/shared/aiprovider"
	"github.com/easyssh/shared/protocol"
)

func (record desktopAISessionRecord) toView() DesktopAISessionView {
	var title string
	if record.CustomTitle {
		title = record.Title
	}
	return DesktopAISessionView{
		Title:            title,
		ID:               record.ID,
		Model:            record.Model,
		PermissionMode:   normalizeDesktopAIPermission(record.PermissionMode),
		Scope:            record.Scope,
		Status:           record.Status,
		CreatedAt:        record.CreatedAt,
		UpdatedAt:        record.UpdatedAt,
		MessageCount:     len(record.Messages),
		TaskCount:        len(record.Tasks),
		DefaultTransport: "ai_sdk_ui",
	}
}

// Wails scope fields have a different order from the generated protocol type.
// Keep these adapters structural; normalization belongs to aipermission.
func desktopAISharedScope(scope *DesktopAISessionScope) *protocol.AISessionScope {
	if scope == nil {
		return nil
	}
	return &protocol.AISessionScope{
		Kind: scope.Kind, TerminalSessionID: scope.TerminalSessionID,
		ServerID: scope.ServerID, ServerName: scope.ServerName,
		Host: scope.Host, Port: scope.Port, Username: scope.Username,
	}
}

func desktopAIScopeFromShared(scope *protocol.AISessionScope) *DesktopAISessionScope {
	if scope == nil {
		return nil
	}
	return &DesktopAISessionScope{
		Kind: scope.Kind, TerminalSessionID: scope.TerminalSessionID,
		ServerID: scope.ServerID, ServerName: scope.ServerName,
		Host: scope.Host, Port: scope.Port, Username: scope.Username,
	}
}

func toAichatUIMessages(messages []DesktopAIMessageView) []aichatui.MessageView {
	result := make([]aichatui.MessageView, 0, len(messages))
	for _, message := range messages {
		attachments := aichatui.AttachmentViews(desktopAIProviderAttachments(message.Attachments))
		result = append(result, aichatui.MessageView{
			ID: message.ID, Role: message.Role, Content: message.Content, Reasoning: message.Reasoning, ServerReferences: message.ServerReferences, ExternalContent: message.ExternalContent,
			Attachments: attachments, Usage: aichatui.UsageFromProvider((*aiprovider.Usage)(message.Usage)),
			ProviderMetadata: aichatui.MetadataFromProvider((*aiprovider.ProviderMetadata)(message.ProviderMetadata)), CreatedAt: parseDesktopAITime(message.CreatedAt),
			StoppedAt: parseDesktopAIStoppedAt(message.StoppedAt),
		})
	}
	return result
}

func desktopAIProviderAttachments(attachments []DesktopAIImageAttachment) []aiprovider.Attachment {
	result := make([]aiprovider.Attachment, 0, len(attachments))
	for _, attachment := range attachments {
		result = append(result, aiprovider.Attachment{ID: attachment.ID, Name: attachment.Name, MediaType: attachment.MediaType, Data: attachment.Data, Size: attachment.Size})
	}
	return result
}

func toAichatUITasks(tasks []DesktopAITaskView) []aichatui.TaskView {
	result := make([]aichatui.TaskView, 0, len(tasks))
	for _, task := range tasks {
		result = append(result, aichatui.TaskView{
			File: task.File, Artifact: task.Artifact, CommandOutput: task.CommandOutput,
			ID:                   task.ID,
			AssistantMessageID:   task.AssistantMessageID,
			ToolCallID:           task.ToolCallID,
			ToolName:             task.ToolName,
			ToolDisplayName:      task.ToolDisplayName,
			Summary:              task.Summary,
			Status:               aichatui.TaskStatus(task.Status),
			Dangerous:            task.Dangerous,
			RequiresConfirmation: task.RequiresConfirmation,
			Arguments:            task.Arguments,
			Result:               task.Result,
			Error:                task.Error,
			CreatedAt:            parseDesktopAITime(task.CreatedAt),
			UpdatedAt:            parseDesktopAITime(task.UpdatedAt),
		})
	}
	return result
}

func parseDesktopAITime(value string) time.Time {
	parsed, err := time.Parse(time.RFC3339Nano, value)
	if err == nil {
		return parsed
	}
	parsed, err = time.Parse(time.RFC3339, value)
	if err == nil {
		return parsed
	}
	return time.Time{}
}

func parseDesktopAIStoppedAt(value string) *time.Time {
	parsed, err := time.Parse(time.RFC3339Nano, value)
	if err != nil {
		return nil
	}
	return &parsed
}
