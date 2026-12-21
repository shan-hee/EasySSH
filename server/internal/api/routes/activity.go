package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (h *Handlers) activity(v1 *middleware.PolicyRoutes, g Guards) {
	dashboardRoutes := v1.Group("/dashboard", g.Owner)
	dashboardRoutes.GET("/overview", middleware.OwnerRoute(protocol.WorkspaceRead, ""), h.Dashboard.GetOverview)
	dashboardRoutes.PUT("/favorites/:id", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Dashboard.SetFavorite)
	dashboardRoutes.PUT("/deployment", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Dashboard.SetDeployment)

	// 所有者审计记录。
	logRoutes := v1.Group("/logs", g.Owner)
	logRoutes.GET("", middleware.OwnerRoute(protocol.ActivityRead, ""), h.AuditLog.ListAll)
	logRoutes.GET("/statistics", middleware.OwnerRoute(protocol.ActivityRead, ""), h.AuditLog.GetAllStatistics)
	logRoutes.GET("/:id", middleware.OwnerRoute(protocol.ActivityRead, ""), h.AuditLog.GetAnyByID)

	// 活动读取在仓储层按可信主体过滤，所有者可查看工作区。
	operationRecordRoutes := v1.Group("/operation-records", g.Execution)
	operationRecordRoutes.GET("", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.OperationRecord.List)
	operationRecordRoutes.GET("/overview", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.OperationRecord.Overview)
	operationRecordRoutes.GET("/statistics", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.OperationRecord.GetStatistics)
	operationRecordRoutes.GET("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.OperationRecord.GetByID)

	// 用户任务与通知实时事件
	realtimeRoutes := v1.Group("/events", g.Execution)
	realtimeRoutes.GET("/stream", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Realtime.Stream)

	// 用户站内通知
	inboxNotificationRoutes := v1.Group("/notifications", g.Owner)
	inboxNotificationRoutes.GET("", middleware.OwnerRoute(protocol.OwnerManage, ""), h.InboxNotification.List)
	inboxNotificationRoutes.POST("/read-all", middleware.OwnerRoute(protocol.OwnerManage, ""), h.InboxNotification.MarkAllRead)
	inboxNotificationRoutes.DELETE("/read", middleware.OwnerRoute(protocol.OwnerManage, ""), h.InboxNotification.ClearRead)
	inboxNotificationRoutes.POST("/:id/read", middleware.OwnerRoute(protocol.OwnerManage, ""), h.InboxNotification.MarkRead)
	inboxNotificationRoutes.DELETE("/:id", middleware.OwnerRoute(protocol.OwnerManage, ""), h.InboxNotification.Delete)

	contentRoutes := v1.Group("/content", g.Execution)
	contentRoutes.GET("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Content.Reference)
	contentRoutes.GET("/:id/bytes", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Content.Read)
}
