package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (r registrar) taskRoutes(v1 *middleware.PolicyRoutes) {
	// 脚本管理路由（需要认证）
	scriptRoutes := v1.Group("/scripts")
	scriptRoutes.Use(r.executionAuth)
	scriptRoutes.Use(middleware.AuditLogMiddleware(r.guards.Audit, nil))
	{
		scriptRoutes.GET("/available", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Script.Available)
		scriptRoutes.GET("", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.Script.List)                // 脚本列表
		scriptRoutes.POST("", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.Script.Create)             // 创建脚本
		scriptRoutes.GET("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.Script.GetByID)         // 脚本详情
		scriptRoutes.PUT("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.Script.Update)          // 更新脚本
		scriptRoutes.DELETE("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.Script.Delete)       // 删除脚本
		scriptRoutes.POST("/:id/execute", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Script.Execute) // 执行脚本
	}

	// 批量任务路由（需要认证）
	batchTaskRoutes := v1.Group("/batch-tasks")
	batchTaskRoutes.Use(r.executionAuth)
	{
		batchTaskRoutes.GET("", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.BatchTask.List)                     // 任务列表
		batchTaskRoutes.POST("", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.BatchTask.Create)                  // 创建任务
		batchTaskRoutes.GET("/statistics", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.BatchTask.GetStatistics) // 统计信息
		batchTaskRoutes.GET("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.BatchTask.GetByID)              // 任务详情
		batchTaskRoutes.PUT("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.BatchTask.Update)               // 更新任务
		batchTaskRoutes.DELETE("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.BatchTask.Delete)            // 删除任务
		batchTaskRoutes.POST("/:id/start", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.BatchTask.Start)         // 启动任务
	}

	// 定时任务路由（需要认证）
	scheduledTaskRoutes := v1.Group("/scheduled-tasks")
	scheduledTaskRoutes.Use(middleware.AuthMiddleware(r.guards.Owner, r.guards.Tickets, r.guards.Security))
	scheduledTaskRoutes.Use(middleware.AuditLogMiddleware(r.guards.Audit, nil))
	{
		scheduledTaskRoutes.GET("", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.ScheduledTask.List)                     // 任务列表
		scheduledTaskRoutes.POST("", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.ScheduledTask.Create)                  // 创建任务
		scheduledTaskRoutes.GET("/statistics", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.ScheduledTask.GetStatistics) // 统计信息
		scheduledTaskRoutes.GET("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.ScheduledTask.GetByID)              // 任务详情
		scheduledTaskRoutes.PUT("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.ScheduledTask.Update)               // 更新任务
		scheduledTaskRoutes.DELETE("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.ScheduledTask.Delete)            // 删除任务
		scheduledTaskRoutes.POST("/:id/toggle", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.ScheduledTask.Toggle)       // 启用/禁用
		scheduledTaskRoutes.POST("/:id/trigger", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.ScheduledTask.Trigger)     // 手动触发
	}
}
