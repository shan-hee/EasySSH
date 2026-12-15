package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (r registrar) assistantRoutes(v1 *middleware.PolicyRoutes) {
	// Chat connection management is owner-only; Telegram never receives an HTTP login scope.
	chatConnections := v1.Group("/chat-connections", middleware.AuthMiddleware(r.guards.Owner, r.guards.Tickets, r.guards.Security), middleware.APIRateLimitMiddleware(r.guards.Security))
	{
		chatConnections.GET("", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.ChatConnection.List)
		chatConnections.POST("", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.ChatConnection.Save)
		chatConnections.GET("/:id", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.ChatConnection.Detail)
		chatConnections.PUT("/:id", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.ChatConnection.Save)
		chatConnections.DELETE("/:id", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.ChatConnection.Delete)
		chatConnections.PATCH("/:id/enabled", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.ChatConnection.SetEnabled)
		chatConnections.POST("/:id/requests/:request_id/approve", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.ChatConnection.ApproveRequest)
		chatConnections.DELETE("/:id/requests/:request_id", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.ChatConnection.IgnoreRequest)
		chatConnections.DELETE("/:id/bindings/:binding_id", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.ChatConnection.Revoke)
		chatConnections.GET("/:id/sessions", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.ChatConnection.Sessions)
		chatConnections.GET("/:id/sessions/:session_id", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.ChatConnection.Transcript)
	}

	// AI聊天路由（需要认证）
	aiChatRoutes := v1.Group("/ai")
	aiChatRoutes.Use(r.executionAuth)
	{
		aiChatRoutes.GET("/config", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.AIRuntimeConfig.GetConfig)
		aiChatRoutes.GET("/sessions", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.AISession.ListSessions)
		aiChatRoutes.GET("/sessions/latest", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.AISession.GetLatestSession)
		aiChatRoutes.POST("/sessions", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.AISession.CreateSession)
		aiChatRoutes.GET("/sessions/:session_id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.AISession.GetSession)
		aiChatRoutes.GET("/sessions/:session_id/history", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.AISession.History)
		aiChatRoutes.GET("/sessions/:session_id/tasks/:task_id/file", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.AISession.GetTaskFile)
		aiChatRoutes.PATCH("/sessions/:session_id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.AISession.RenameSession)
		aiChatRoutes.POST("/sessions/:session_id/chat", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.AISession.Chat)
		aiChatRoutes.GET("/sessions/:session_id/chat/stream", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.AISession.ResumeChat)
		aiChatRoutes.POST("/sessions/:session_id/cancel", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.AISession.CancelSession)
		aiChatRoutes.PATCH("/sessions/:session_id/messages/:message_id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.AISession.UpdateMessage)
		aiChatRoutes.DELETE("/sessions/:session_id/messages/:message_id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.AISession.DeleteMessage)
		aiChatRoutes.DELETE("/sessions/:session_id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.AISession.DeleteSession)
	}
}
