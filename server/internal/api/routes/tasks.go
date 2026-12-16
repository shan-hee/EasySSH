package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (h *Handlers) tasks(v1 *middleware.PolicyRoutes, g Guards) {
	// 统一任务运行中心
	taskCenterRoutes := v1.Group("/tasks", g.Execution)
	taskCenterRoutes.GET("", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.TaskCenter.List)
	taskCenterRoutes.GET("/statistics", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.TaskCenter.Statistics)
	taskCenterRoutes.GET("/:id/events", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.TaskCenter.Events)
	taskCenterRoutes.GET("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.TaskCenter.Get)
	taskCenterRoutes.POST("/:id/cancel", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.TaskCenter.Cancel)
	taskCenterRoutes.POST("/:id/retry", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.TaskCenter.Retry)

	scriptRoutes := v1.Group("/scripts", g.Execution, g.Audit)
	scriptRoutes.GET("/available", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Script.Available)
	scriptRoutes.GET("", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.Script.List)
	scriptRoutes.POST("", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.Script.Create)
	scriptRoutes.GET("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.Script.GetByID)
	scriptRoutes.PUT("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.Script.Update)
	scriptRoutes.DELETE("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.Script.Delete)
	scriptRoutes.POST("/:id/execute", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Script.Execute)

	batchTaskRoutes := v1.Group("/batch-tasks", g.Execution)
	batchTaskRoutes.GET("", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.BatchTask.List)
	batchTaskRoutes.POST("", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.BatchTask.Create)
	batchTaskRoutes.GET("/statistics", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.BatchTask.GetStatistics)
	batchTaskRoutes.GET("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.BatchTask.GetByID)
	batchTaskRoutes.PUT("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.BatchTask.Update)
	batchTaskRoutes.DELETE("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.BatchTask.Delete)
	batchTaskRoutes.POST("/:id/start", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.BatchTask.Start)

	scheduledTaskRoutes := v1.Group("/scheduled-tasks", g.Owner, g.Audit)
	scheduledTaskRoutes.GET("", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.ScheduledTask.List)
	scheduledTaskRoutes.POST("", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.ScheduledTask.Create)
	scheduledTaskRoutes.GET("/statistics", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.ScheduledTask.GetStatistics)
	scheduledTaskRoutes.GET("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.ScheduledTask.GetByID)
	scheduledTaskRoutes.PUT("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.ScheduledTask.Update)
	scheduledTaskRoutes.DELETE("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.ScheduledTask.Delete)
	scheduledTaskRoutes.POST("/:id/toggle", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.ScheduledTask.Toggle)
	scheduledTaskRoutes.POST("/:id/trigger", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.ScheduledTask.Trigger)
}
