package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (r registrar) connectionRoutes(v1 *middleware.PolicyRoutes) {
	automationRoutes := v1.Group("/automation", r.executionAuth, middleware.APIRateLimitMiddleware(r.guards.Security))
	automationRoutes.GET("/tools", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Automation.Catalog)
	automationRoutes.POST("/tools/:name", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Automation.Call)
	v1.POST("/mcp", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Access.Authenticate(), middleware.APIRateLimitMiddleware(r.guards.Security), r.handlers.Automation.MCP)
	v1.GET("/mcp", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Access.Authenticate(), r.handlers.Automation.MCP)
	v1.DELETE("/mcp", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Access.Authenticate(), r.handlers.Automation.MCP)
	v1.GET("/rdp/status", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.executionAuth, r.handlers.RDP.Status)
	rdpRoutes := v1.Group("/rdp/:server_id", r.executionAuth)
	rdpRoutes.GET("/config", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.RDP.Get)
	rdpRoutes.PUT("/config", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.RDP.Save)
	rdpRoutes.GET("/ws", middleware.AccessRoute(protocol.RDPConnect, "server_id"), middleware.ConnectionContext(r.guards.Runtime, "server_id"), r.handlers.RDPWS.Connect)
	vncRoutes := v1.Group("/vnc/:server_id", r.executionAuth)
	vncRoutes.GET("/config", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.VNC.Get)
	vncRoutes.PUT("/config", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.VNC.Save)
	vncRoutes.GET("/ws", middleware.AccessRoute(protocol.VNCConnect, "server_id"), middleware.ConnectionContext(r.guards.Runtime, "server_id"), r.handlers.VNCWS.Connect)

	connectionRoutes := v1.Group("/connections", r.executionAuth)
	connectionRoutes.POST("", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Connection.Create)
	connectionRoutes.POST("/:id/heartbeat", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Connection.Heartbeat)
	connectionRoutes.DELETE("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Connection.Close)

	// 服务器路由（需要认证）
	serverRoutes := v1.Group("/servers")
	serverRoutes.Use(r.executionAuth)
	serverRoutes.Use(middleware.AuditLogMiddleware(r.guards.Audit, nil))
	{
		serverRoutes.GET("", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Server.List)                     // 列表
		serverRoutes.GET("/statistics", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Server.GetStatistics) // 统计
		serverRoutes.GET("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Server.GetByID)              // 详情

		serverRoutes.POST("", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.Server.Create)           // 创建
		serverRoutes.PATCH("/reorder", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.Server.Reorder) // 批量更新排序
		serverRoutes.PUT("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.Server.Update)        // 更新
		serverRoutes.DELETE("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.Server.Delete)     // 删除
	}

	groupRoutes := v1.Group("/server-groups")
	groupRoutes.Use(r.executionAuth, middleware.AuditLogMiddleware(r.guards.Audit, nil))
	groupRoutes.GET("", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.ServerGroup.List)
	groupRoutes.POST("", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.ServerGroup.Create)
	groupRoutes.PUT("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.ServerGroup.Update)
	groupRoutes.DELETE("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.ServerGroup.Delete)

	// SSH 路由（需要认证）
	sshRoutes := v1.Group("/ssh")
	sshRoutes.Use(r.executionAuth)
	{
		// WebSocket 终端
		sshRoutes.GET(
			"/terminal/:server_id",
			middleware.AccessRoute(protocol.TerminalConnect, "server_id"), middleware.ConnectionContext(r.guards.Runtime, "server_id"), r.handlers.Terminal.HandleSSH,
		)

		// 会话管理 REST API
		sshRoutes.GET("/sessions", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.SSH.ListSessions)        // 会话列表
		sshRoutes.GET("/sessions/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.SSH.GetSession)      // 会话详情
		sshRoutes.DELETE("/sessions/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.SSH.CloseSession) // 关闭会话
		sshRoutes.GET("/statistics", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.SSH.GetStatistics)     // 统计信息
	}

	systemRoutes := v1.Group("/system/:serverId")
	systemRoutes.Use(r.executionAuth, middleware.ConnectionContext(r.guards.Runtime, "serverId"))
	systemRoutes.GET("/:kind", middleware.AccessRoute(protocol.MonitorRead, "serverId"), r.handlers.SystemInfo.Snapshot)

	// Docker 路由（需要认证）
	dockerRoutes := v1.Group("/docker/:serverId")
	dockerRoutes.Use(r.executionAuth, middleware.ConnectionContext(r.guards.Runtime, "serverId"))
	{
		dockerRoutes.GET("/tasks/:taskId", middleware.AccessRoute(protocol.DockerManage, "serverId"), r.handlers.Docker.Result)
		dockerRoutes.GET("/containers", middleware.AccessRoute(protocol.DockerRead, "serverId"), r.handlers.Docker.ListContainers)
		dockerRoutes.GET("/containers/:id/stats", middleware.AccessRoute(protocol.DockerRead, "serverId"), r.handlers.Docker.GetContainerStat)
		dockerRoutes.GET("/containers/:id/logs", middleware.AccessRoute(protocol.DockerRead, "serverId"), r.handlers.Docker.GetContainerLogs)
		dockerRoutes.GET("/containers/:id/check-update", middleware.AccessRoute(protocol.DockerRead, "serverId"), r.handlers.Docker.CheckContainerImageUpdate)
		dockerRoutes.POST("/containers/:id/start", middleware.AccessRoute(protocol.DockerManage, "serverId"), r.handlers.Docker.StartContainer)
		dockerRoutes.POST("/containers/:id/stop", middleware.AccessRoute(protocol.DockerManage, "serverId"), r.handlers.Docker.StopContainer)
		dockerRoutes.POST("/containers/:id/restart", middleware.AccessRoute(protocol.DockerManage, "serverId"), r.handlers.Docker.RestartContainer)
		dockerRoutes.POST("/containers/:id/pause", middleware.AccessRoute(protocol.DockerManage, "serverId"), r.handlers.Docker.PauseContainer)
		dockerRoutes.POST("/containers/:id/unpause", middleware.AccessRoute(protocol.DockerManage, "serverId"), r.handlers.Docker.UnpauseContainer)
		dockerRoutes.DELETE("/containers/:id", middleware.AccessRoute(protocol.DockerManage, "serverId"), r.handlers.Docker.RemoveContainer)
		dockerRoutes.GET("/images", middleware.AccessRoute(protocol.DockerRead, "serverId"), r.handlers.Docker.ListImages)
		dockerRoutes.GET("/system", middleware.AccessRoute(protocol.DockerRead, "serverId"), r.handlers.Docker.GetSystemInfo)
		dockerRoutes.GET("/stats", middleware.AccessRoute(protocol.DockerRead, "serverId"), r.handlers.Docker.GetStats)
		dockerRoutes.GET("/resources", middleware.AccessRoute(protocol.DockerRead, "serverId"), r.handlers.Docker.GetResources)
	}

	// 监控 WebSocket 路由（需要认证）
	monitorRoutes := v1.Group("/monitor")
	monitorRoutes.Use(r.executionAuth, middleware.ConnectionContext(r.guards.Runtime, "server_id"))
	{
		// WebSocket 实时监控 - 使用 server_id 查找活跃会话
		monitorRoutes.GET("/server/:server_id", middleware.AccessRoute(protocol.MonitorRead, "server_id"), r.handlers.Monitor.HandleMonitor) // 实时监控 WebSocket
	}
}
