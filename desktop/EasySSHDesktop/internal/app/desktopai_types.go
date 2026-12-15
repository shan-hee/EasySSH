package app

import (
	"github.com/easyssh/shared/aichatui"
	"github.com/easyssh/shared/aipermission"
	"github.com/easyssh/shared/aiworkspace"
	"github.com/easyssh/shared/protocol"
)

type DesktopAIPermissionMode string

const (
	DesktopAIPermissionReadonly   DesktopAIPermissionMode = aipermission.ModeReadonly
	DesktopAIPermissionBalanced   DesktopAIPermissionMode = aipermission.ModeBalanced
	DesktopAIPermissionPrivileged DesktopAIPermissionMode = aipermission.ModePrivileged
)

type DesktopAISessionStatus string

const (
	DesktopAISessionIdle                DesktopAISessionStatus = "idle"
	DesktopAISessionRunning             DesktopAISessionStatus = "running"
	DesktopAISessionWaitingConfirmation DesktopAISessionStatus = "waiting_confirmation"
	DesktopAISessionClosed              DesktopAISessionStatus = "closed"
)

const desktopAISessionEvent = "easyssh:desktop-ai:session-event"

type DesktopAITaskStatus string

const (
	DesktopAITaskQueued         DesktopAITaskStatus = "queued"
	DesktopAITaskWaitingConfirm DesktopAITaskStatus = "waiting_confirm"
	DesktopAITaskRunning        DesktopAITaskStatus = "running"
	DesktopAITaskSucceeded      DesktopAITaskStatus = "succeeded"
	DesktopAITaskFailed         DesktopAITaskStatus = "failed"
	DesktopAITaskUnknown        DesktopAITaskStatus = "unknown"
	DesktopAITaskCancelled      DesktopAITaskStatus = "cancelled"
)

type desktopAIConfirmStrategy string

const (
	desktopAIConfirmNone desktopAIConfirmStrategy = "none"
	desktopAIConfirmUser desktopAIConfirmStrategy = "user"
)

type DesktopAISessionScope struct {
	Kind              string `json:"kind,omitempty"`
	TerminalSessionID string `json:"terminal_session_id,omitempty"`
	ServerID          string `json:"server_id,omitempty"`
	ServerName        string `json:"server_name,omitempty"`
	Host              string `json:"host,omitempty"`
	Port              int    `json:"port,omitempty"`
	Username          string `json:"username,omitempty"`
}

type DesktopAIImageAttachment struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	MediaType string `json:"media_type"`
	Data      string `json:"data"`
	Size      int64  `json:"size"`
}

type DesktopAIUsage struct {
	InputTokens      int64 `json:"input_tokens"`
	OutputTokens     int64 `json:"output_tokens"`
	CachedTokens     int64 `json:"cached_tokens,omitempty"`
	CacheWriteTokens int64 `json:"cache_write_tokens,omitempty"`
	ReasoningTokens  int64 `json:"reasoning_tokens,omitempty"`
	TotalTokens      int64 `json:"total_tokens"`
}

type DesktopAIProviderMetadata struct {
	Provider            string `json:"provider"`
	API                 string `json:"api"`
	Endpoint            string `json:"endpoint,omitempty"`
	RequestID           string `json:"request_id,omitempty"`
	ResponseID          string `json:"response_id,omitempty"`
	Model               string `json:"model,omitempty"`
	FinishReason        string `json:"finish_reason,omitempty"`
	ServiceTier         string `json:"service_tier,omitempty"`
	EstimatedCostMicros int64  `json:"estimated_cost_micros,omitempty"`
	CostEstimateKind    string `json:"cost_estimate_kind,omitempty"`
}

type DesktopAIMessageView struct {
	ExternalContent  bool                       `json:"external_content,omitempty"`
	ServerReferences []aichatui.ServerReference `json:"server_references,omitempty"`
	ID               string                     `json:"id"`
	Role             string                     `json:"role"`
	Content          string                     `json:"content"`
	Reasoning        string                     `json:"reasoning,omitempty"`
	Attachments      []DesktopAIImageAttachment `json:"attachments,omitempty"`
	Usage            *DesktopAIUsage            `json:"usage,omitempty"`
	ProviderMetadata *DesktopAIProviderMetadata `json:"provider_metadata,omitempty"`
	CreatedAt        string                     `json:"created_at"`
	StoppedAt        string                     `json:"stopped_at,omitempty"`
}

type DesktopAITaskView struct {
	File                 *aiworkspace.FileSummary  `json:"file,omitempty"`
	Artifact             *aiworkspace.FileArtifact `json:"artifact,omitempty"`
	CommandOutput        string                    `json:"command_output,omitempty"`
	ID                   string                    `json:"id"`
	AssistantMessageID   string                    `json:"assistant_message_id,omitempty"`
	ToolCallID           string                    `json:"tool_call_id"`
	ToolName             string                    `json:"tool_name"`
	ToolDisplayName      string                    `json:"tool_display_name,omitempty"`
	Summary              string                    `json:"summary,omitempty"`
	Status               DesktopAITaskStatus       `json:"status"`
	Dangerous            bool                      `json:"dangerous"`
	RequiresConfirmation bool                      `json:"requires_confirmation"`
	Arguments            map[string]any            `json:"arguments,omitempty"`
	Result               string                    `json:"result,omitempty"`
	Error                string                    `json:"error,omitempty"`
	CreatedAt            string                    `json:"created_at"`
	UpdatedAt            string                    `json:"updated_at"`
	CustomTitle          bool                      `json:"custom_title,omitempty"`
}

type DesktopAISessionView struct {
	Title            string                  `json:"title,omitempty"`
	ID               string                  `json:"id"`
	Model            string                  `json:"model"`
	PermissionMode   DesktopAIPermissionMode `json:"permission_mode"`
	Scope            *DesktopAISessionScope  `json:"scope,omitempty"`
	Status           DesktopAISessionStatus  `json:"status"`
	CreatedAt        string                  `json:"created_at"`
	UpdatedAt        string                  `json:"updated_at"`
	MessageCount     int                     `json:"message_count"`
	TaskCount        int                     `json:"task_count"`
	DefaultTransport string                  `json:"default_transport"`
}

type DesktopAISessionListItem struct {
	Preview        string                  `json:"preview,omitempty"`
	ID             string                  `json:"id"`
	Model          string                  `json:"model"`
	PermissionMode DesktopAIPermissionMode `json:"permission_mode"`
	Status         DesktopAISessionStatus  `json:"status"`
	Scope          *DesktopAISessionScope  `json:"scope,omitempty"`
	Title          string                  `json:"title"`
	CustomTitle    bool                    `json:"custom_title"`
	MessageCount   int                     `json:"message_count"`
	TaskCount      int                     `json:"task_count"`
	CreatedAt      string                  `json:"created_at"`
	UpdatedAt      string                  `json:"updated_at"`
}

type DesktopAIListSessionsParams struct {
	Page              int    `json:"page,omitempty"`
	Limit             int    `json:"limit,omitempty"`
	Q                 string `json:"q,omitempty"`
	ScopeKind         string `json:"scope_kind,omitempty"`
	TerminalSessionID string `json:"terminal_session_id,omitempty"`
	ServerID          string `json:"server_id,omitempty"`
}

type DesktopAIListSessionsResult struct {
	Items []DesktopAISessionListItem `json:"items"`
	Total int                        `json:"total"`
}

type DesktopAICreateSessionInput struct {
	Model          string                  `json:"model,omitempty"`
	PermissionMode DesktopAIPermissionMode `json:"permission_mode,omitempty"`
	Scope          *DesktopAISessionScope  `json:"scope,omitempty"`
}

type DesktopAICreateSessionResponse struct {
	SessionID        string               `json:"session_id"`
	Session          DesktopAISessionView `json:"session"`
	DefaultTransport string               `json:"default_transport"`
}

type DesktopAISendMessageInput struct {
	ReasoningEffort  string                     `json:"reasoning_effort,omitempty"`
	ServerReferences []aichatui.ServerReference `json:"server_references,omitempty"`
	SessionID        string                     `json:"session_id"`
	Content          string                     `json:"content"`
	Context          string                     `json:"context,omitempty"`
	Model            string                     `json:"model,omitempty"`
	PermissionMode   DesktopAIPermissionMode    `json:"permission_mode,omitempty"`
	Scope            *DesktopAISessionScope     `json:"scope,omitempty"`
	Attachments      []DesktopAIImageAttachment `json:"attachments,omitempty"`
	MessageID        string                     `json:"message_id"`
}

type DesktopAIUpdateMessageInput struct {
	ServerReferences []aichatui.ServerReference `json:"server_references,omitempty"`
	SessionID        string                     `json:"session_id"`
	MessageID        string                     `json:"message_id"`
	Content          string                     `json:"content"`
}

type DesktopAIRegenerateMessageInput struct {
	ReasoningEffort string                  `json:"reasoning_effort,omitempty"`
	SessionID       string                  `json:"session_id"`
	MessageID       string                  `json:"message_id"`
	Context         string                  `json:"context,omitempty"`
	Model           string                  `json:"model,omitempty"`
	PermissionMode  DesktopAIPermissionMode `json:"permission_mode,omitempty"`
	Scope           *DesktopAISessionScope  `json:"scope,omitempty"`
}

type DesktopAIToolApprovalInput struct {
	ReasoningEffort string `json:"reasoning_effort,omitempty"`
	SessionID       string `json:"session_id"`
	ID              string `json:"id"`
	Approved        *bool  `json:"approved"`
	Reason          string `json:"reason,omitempty"`
}

type DesktopAISessionEvent struct {
	Output    *protocol.AITaskOutputDelta `json:"output,omitempty"`
	Task      *DesktopAITaskView          `json:"task,omitempty"`
	SessionID string                      `json:"session_id"`
	Type      string                      `json:"type"`
	Session   *DesktopAISessionView       `json:"session,omitempty"`
	Delta     *protocol.AITextDelta       `json:"delta,omitempty"`
	History   *protocol.AIHistoryChange   `json:"history,omitempty"`
	Error     string                      `json:"error,omitempty"`
}
