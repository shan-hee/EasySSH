package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (r registrar) activityRoutes(v1 *middleware.PolicyRoutes) {
	// 监控路由（需要认证）
	monitoringRoutes := v1.Group("/monitoring")
	monitoringRoutes.Use(middleware.AuthMiddleware(r.guards.Owner, r.guards.Tickets, r.guards.Security))
	{
		monitoringRoutes.GET("/resources", middleware.OwnerRoute(protocol.WorkspaceRead, ""), r.handlers.Monitoring.GetAllResources)                 // 所有服务器资源概览
		monitoringRoutes.POST("/datasource/test", middleware.OwnerRoute(protocol.WorkspaceRead, ""), r.handlers.Monitoring.TestDataSourceConnection) // 测试数据源连接
	}

	// 仪表盘聚合路由（需要认证）
	dashboardRoutes := v1.Group("/dashboard")
	dashboardRoutes.Use(middleware.AuthMiddleware(r.guards.Owner, r.guards.Tickets, r.guards.Security))
	{
		dashboardRoutes.GET("/overview", middleware.OwnerRoute(protocol.WorkspaceRead, ""), r.handlers.Dashboard.GetOverview) // 仪表盘聚合概览
		dashboardRoutes.GET("/world-data", middleware.OwnerRoute(protocol.WorkspaceRead, ""), r.handlers.LocalData.GetWorldData)
		dashboardRoutes.PUT("/favorites/:id", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Dashboard.SetFavorite)
		dashboardRoutes.PUT("/deployment", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Dashboard.SetDeployment)
		dashboardRoutes.PUT("/deployment-location", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Dashboard.SetDeploymentLocation)
	}

	// 全部日志路由（团队治理，需要管理员审计权限）
	logRoutes := v1.Group("/logs")
	logRoutes.Use(middleware.AuthMiddleware(r.guards.Owner, r.guards.Tickets, r.guards.Security))
	{
		logRoutes.GET("", middleware.OwnerRoute(protocol.ActivityRead, ""), r.handlers.AuditLog.ListAll)
		logRoutes.GET("/statistics", middleware.OwnerRoute(protocol.ActivityRead, ""), r.handlers.AuditLog.GetAllStatistics)
		logRoutes.GET("/:id", middleware.OwnerRoute(protocol.ActivityRead, ""), r.handlers.AuditLog.GetAnyByID)
	}

	// 活动读取在仓储层按可信主体过滤，所有者可查看工作区。
	operationRecordRoutes := v1.Group("/operation-records")
	operationRecordRoutes.Use(r.executionAuth)
	{
		operationRecordRoutes.GET("", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.OperationRecord.List)
		operationRecordRoutes.GET("/overview", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.OperationRecord.Overview)
		operationRecordRoutes.GET("/statistics", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.OperationRecord.GetStatistics)
		operationRecordRoutes.GET("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.OperationRecord.GetByID)
	}

	// 用户任务与通知实时事件
	realtimeRoutes := v1.Group("/events")
	realtimeRoutes.Use(r.executionAuth)
	{
		realtimeRoutes.GET("/stream", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Realtime.Stream)
	}

	// 统一任务运行中心
	taskCenterRoutes := v1.Group("/tasks")
	taskCenterRoutes.Use(r.executionAuth)
	{
		taskCenterRoutes.GET("", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.TaskCenter.List)
		taskCenterRoutes.GET("/statistics", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.TaskCenter.Statistics)
		taskCenterRoutes.GET("/:id/events", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.TaskCenter.Events)
		taskCenterRoutes.GET("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.TaskCenter.Get)
		taskCenterRoutes.POST("/:id/cancel", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.TaskCenter.Cancel)
		taskCenterRoutes.POST("/:id/retry", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.TaskCenter.Retry)
	}

	// 用户站内通知
	inboxNotificationRoutes := v1.Group("/notifications")
	inboxNotificationRoutes.Use(middleware.AuthMiddleware(r.guards.Owner, r.guards.Tickets, r.guards.Security))
	{
		inboxNotificationRoutes.GET("", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.InboxNotification.List)
		inboxNotificationRoutes.POST("/read-all", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.InboxNotification.MarkAllRead)
		inboxNotificationRoutes.DELETE("/read", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.InboxNotification.ClearRead)
		inboxNotificationRoutes.POST("/:id/read", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.InboxNotification.MarkRead)
		inboxNotificationRoutes.DELETE("/:id", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.InboxNotification.Delete)
	}

	// Content references are scoped to the execution identity and are read
	// through the same access policy as the activity and task projections.
}
