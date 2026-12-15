package app

import (
	"encoding/json"
	"fmt"
	"strings"
)

func desktopAIStringArg(args map[string]any, key string) string {
	value, ok := args[key]
	if !ok || value == nil {
		return ""
	}
	switch typed := value.(type) {
	case string:
		return strings.TrimSpace(typed)
	default:
		return strings.TrimSpace(fmt.Sprint(typed))
	}
}

func desktopAIContentArg(args map[string]any, key string) string {
	value, ok := args[key]
	if !ok || value == nil {
		return ""
	}
	switch typed := value.(type) {
	case string:
		return typed
	default:
		return fmt.Sprint(typed)
	}
}

func desktopAIIntArg(args map[string]any, key string, fallback int) int {
	value, ok := args[key]
	if !ok || value == nil {
		return fallback
	}
	switch typed := value.(type) {
	case int:
		return typed
	case int64:
		return int(typed)
	case float64:
		return int(typed)
	case json.Number:
		number, err := typed.Int64()
		if err == nil {
			return int(number)
		}
	case string:
		var parsed int
		if _, err := fmt.Sscanf(strings.TrimSpace(typed), "%d", &parsed); err == nil {
			return parsed
		}
	}
	return fallback
}

func desktopAIFileMutationError(action string, info DesktopSFTPFileInfo, err error) desktopAIToolResult {
	title := action + "未完成"
	if info.Operation != nil && info.Operation.Status == "succeeded" {
		// The remote operation is already confirmed. A local persistence error
		// must not turn it into a failed tool and encourage repeating the effect.
		return desktopAIToolJSON(action+"已完成，但本机任务记录未能保存；不要重复执行", map[string]any{"file": info, "record_error": err.Error()})
	}
	if info.Operation != nil && info.Operation.Status == "unknown" {
		title = action + "结果未知，远端可能已经变更；先只读核对，不能直接重试"
	}
	result := desktopAIToolJSON(title, map[string]any{"operation": info.Operation, "error": err.Error()})
	result.Unknown = info.Operation != nil && info.Operation.Status == "unknown"
	result.Cancelled = info.Operation != nil && info.Operation.Status == "canceled"
	result.IsError = !result.Unknown && !result.Cancelled
	return result
}

func desktopAIToolError(message string) desktopAIToolResult {
	return desktopAIToolResult{Content: message, IsError: true}
}

func desktopAIToolJSON(title string, value any) desktopAIToolResult {
	return desktopAIToolResult{Content: strings.TrimSpace(title) + ":\n" + desktopAIJSON(value)}
}
