package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (h *Handlers) assistant(v1 *middleware.PolicyRoutes, g Guards) {
	automationRoutes := v1.Group("/automation", g.Execution, g.APILimit)
	automationRoutes.GET("/tools", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Automation.Catalog)
	automationRoutes.POST("/tools/:name", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Automation.Call)
	v1.POST("/mcp", middleware.AccessRoute(protocol.WorkspaceRead, ""), g.Visitor, g.APILimit, h.Automation.MCP)
	v1.GET("/mcp", middleware.AccessRoute(protocol.WorkspaceRead, ""), g.Visitor, h.Automation.MCP)
	v1.DELETE("/mcp", middleware.AccessRoute(protocol.WorkspaceRead, ""), g.Visitor, h.Automation.MCP)

	// Chat connection management is owner-only; Telegram never receives an HTTP login scope.
	chatConnections := v1.Group("/chat-connections", g.Owner, g.APILimit)
	chatConnections.GET("", middleware.OwnerRoute(protocol.OwnerManage, ""), h.ChatConnection.List)
	chatConnections.POST("", middleware.OwnerRoute(protocol.OwnerManage, ""), h.ChatConnection.Save)
	chatConnections.GET("/:id", middleware.OwnerRoute(protocol.OwnerManage, ""), h.ChatConnection.Detail)
	chatConnections.PUT("/:id", middleware.OwnerRoute(protocol.OwnerManage, ""), h.ChatConnection.Save)
	chatConnections.DELETE("/:id", middleware.OwnerRoute(protocol.OwnerManage, ""), h.ChatConnection.Delete)
	chatConnections.PATCH("/:id/enabled", middleware.OwnerRoute(protocol.OwnerManage, ""), h.ChatConnection.SetEnabled)
	chatConnections.POST("/:id/requests/:request_id/approve", middleware.OwnerRoute(protocol.OwnerManage, ""), h.ChatConnection.ApproveRequest)
	chatConnections.DELETE("/:id/requests/:request_id", middleware.OwnerRoute(protocol.OwnerManage, ""), h.ChatConnection.IgnoreRequest)
	chatConnections.DELETE("/:id/bindings/:binding_id", middleware.OwnerRoute(protocol.OwnerManage, ""), h.ChatConnection.Revoke)
	chatConnections.GET("/:id/sessions", middleware.OwnerRoute(protocol.OwnerManage, ""), h.ChatConnection.Sessions)
	chatConnections.GET("/:id/sessions/:session_id", middleware.OwnerRoute(protocol.OwnerManage, ""), h.ChatConnection.Transcript)

	aiChatRoutes := v1.Group("/ai", g.Execution)
	aiChatRoutes.GET("/config", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.AIRuntimeConfig.GetConfig)
	aiChatRoutes.GET("/sessions", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.AISession.ListSessions)
	aiChatRoutes.GET("/sessions/latest", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.AISession.GetLatestSession)
	aiChatRoutes.POST("/sessions", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.AISession.CreateSession)
	aiChatRoutes.GET("/sessions/:session_id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.AISession.GetSession)
	aiChatRoutes.GET("/sessions/:session_id/history", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.AISession.History)
	aiChatRoutes.GET("/sessions/:session_id/tasks/:task_id/file", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.AISession.GetTaskFile)
	aiChatRoutes.PATCH("/sessions/:session_id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.AISession.RenameSession)
	aiChatRoutes.POST("/sessions/:session_id/chat", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.AISession.Chat)
	aiChatRoutes.GET("/sessions/:session_id/chat/stream", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.AISession.ResumeChat)
	aiChatRoutes.POST("/sessions/:session_id/cancel", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.AISession.CancelSession)
	aiChatRoutes.PATCH("/sessions/:session_id/messages/:message_id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.AISession.UpdateMessage)
	aiChatRoutes.DELETE("/sessions/:session_id/messages/:message_id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.AISession.DeleteMessage)
	aiChatRoutes.DELETE("/sessions/:session_id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.AISession.DeleteSession)
}
