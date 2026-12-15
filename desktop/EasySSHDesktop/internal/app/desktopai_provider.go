package app

import (
	"context"
	"encoding/json"
	"strings"

	"github.com/easyssh/shared/aichatui"
	"github.com/easyssh/shared/aipermission"
	"github.com/easyssh/shared/aiprovider"
	"github.com/easyssh/shared/aitools"
)

func (s *DesktopAIService) completeChat(ctx context.Context, config desktopAIConfigRecord, record desktopAISessionRecord, contextText string, model string, reasoningEffort string, onEvent func(aiprovider.Event) error) (aiprovider.TurnResult, error) {
	factory := aiprovider.NewFactory()
	result, err := factory.StreamTurn(ctx, aiprovider.Config{
		Provider: config.Provider,
		APIKey:   strings.TrimSpace(config.APIKey),
		Endpoint: strings.TrimSpace(config.Endpoint),
		Model:    model,
	}, aiprovider.TurnRequest{
		ReasoningEffort: reasoningEffort,
		Model:           model,
		Messages:        desktopAIProviderMessages(record, contextText),
		Tools:           desktopAIProviderToolSpecs(desktopAIVisibleToolSpecs(record.PermissionMode, record.Scope)),
	}, func(event aiprovider.Event) error {
		if onEvent != nil {
			return onEvent(event)
		}
		return nil
	})
	if err != nil {
		return aiprovider.TurnResult{}, err
	}
	return result, nil
}

func desktopAIProviderMessages(record desktopAISessionRecord, contextText string) []aiprovider.Message {
	tools := desktopAIVisibleToolSpecs(record.PermissionMode, record.Scope)
	result := []aiprovider.Message{{
		Role:    "system",
		Content: aitools.SystemPrompt("你是 EasySSH Desktop 的本地服务器管理助手，可以帮助个人用户管理和操作本机保存的 SSH 服务器。", string(record.PermissionMode), desktopAIProviderToolSpecs(tools), desktopAISharedScope(record.Scope)),
	}}
	contextText = strings.TrimSpace(contextText)

	for _, message := range record.Messages {
		if message.Role != "user" && message.Role != "assistant" {
			continue
		}
		content := aichatui.ContentWithServerReferences(message.Content, message.ServerReferences)
		providerMessage := aiprovider.Message{
			Role: message.Role, Content: content,
			Attachments: desktopAIProviderAttachments(message.Attachments),
		}
		if message.Role == "assistant" {
			providerMessage.ToolCalls = desktopAIProviderToolCalls(record.Tasks, message.ID)
			if message.StoppedAt != "" && strings.TrimSpace(content) == "" && len(providerMessage.ToolCalls) == 0 {
				continue
			}
		}
		result = append(result, providerMessage)

		if message.Role == "assistant" {
			result = append(result, desktopAIToolResultMessages(record.Tasks, message.ID)...)
		}
	}
	if contextText != "" {
		result = append(result, aiprovider.Message{Role: "user", Content: aipermission.ExternalContext(contextText)})
	}

	return result
}

func desktopAIProviderToolSpecs(tools []desktopAIToolSpec) []aiprovider.ToolSpec {
	if len(tools) == 0 {
		return nil
	}

	result := make([]aiprovider.ToolSpec, 0, len(tools))
	for _, tool := range tools {
		result = append(result, aiprovider.ToolSpec{
			Name:        tool.Name,
			DisplayName: tool.DisplayName,
			Description: tool.Description,
			Parameters:  tool.Parameters,
			Dangerous:   tool.Dangerous,
		})
	}
	return result
}

func desktopAIProviderToolCalls(tasks []DesktopAITaskView, assistantMessageID string) []aiprovider.ToolCall {
	if len(tasks) == 0 {
		return nil
	}

	result := make([]aiprovider.ToolCall, 0)
	for _, task := range tasks {
		if task.AssistantMessageID != assistantMessageID || task.ToolCallID == "" || task.ToolName == "" {
			continue
		}
		result = append(result, aiprovider.ToolCall{
			ID:        task.ToolCallID,
			Name:      task.ToolName,
			Arguments: desktopAIEncodeArguments(task.Arguments),
		})
	}
	return result
}

func desktopAIToolResultMessages(tasks []DesktopAITaskView, assistantMessageID string) []aiprovider.Message {
	if len(tasks) == 0 {
		return nil
	}

	result := make([]aiprovider.Message, 0)
	for _, task := range tasks {
		if task.AssistantMessageID != assistantMessageID || task.ToolCallID == "" {
			continue
		}
		switch task.Status {
		case DesktopAITaskSucceeded:
			result = append(result, aiprovider.Message{
				Role:       "tool",
				Content:    strings.TrimSpace(task.Result),
				ToolCallID: task.ToolCallID,
			})
		case DesktopAITaskUnknown:
			result = append(result, aiprovider.Message{
				Role: "tool", Content: "工具执行结果未知，远端可能已发生变化。先只读核对，不能直接重试：" + strings.TrimSpace(task.Result), ToolCallID: task.ToolCallID,
			})
		case DesktopAITaskFailed:
			result = append(result, aiprovider.Message{
				Role:       "tool",
				Content:    "工具执行失败: " + strings.TrimSpace(desktopAIFirstNonEmpty(task.Error, task.Result)),
				ToolCallID: task.ToolCallID,
			})
		case DesktopAITaskCancelled:
			result = append(result, aiprovider.Message{
				Role:       "tool",
				Content:    desktopAIFirstNonEmpty(task.Result, "用户已拒绝执行该操作。"),
				ToolCallID: task.ToolCallID,
			})
		}
	}
	return result
}

func desktopAIEncodeArguments(args map[string]any) json.RawMessage {
	if args == nil {
		return json.RawMessage("{}")
	}
	data, err := json.Marshal(args)
	if err != nil {
		return json.RawMessage("{}")
	}
	return json.RawMessage(data)
}
