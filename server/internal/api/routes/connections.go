package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (h *Handlers) connections(v1 *middleware.PolicyRoutes, g Guards) {
	v1.GET("/rdp/status", middleware.AccessRoute(protocol.WorkspaceRead, ""), g.Execution, h.RDP.Status)
	rdpRoutes := v1.Group("/rdp/:server_id", g.Execution)
	rdpRoutes.GET("/config", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.RDP.Get)
	rdpRoutes.PUT("/config", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.RDP.Save)
	rdpRoutes.GET("/ws", middleware.AccessRoute(protocol.RDPConnect, "server_id"), middleware.ConnectionContext(g.Runtime, "server_id"), h.RDPWS.Connect)
	vncRoutes := v1.Group("/vnc/:server_id", g.Execution)
	vncRoutes.GET("/config", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.VNC.Get)
	vncRoutes.PUT("/config", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.VNC.Save)
	vncRoutes.GET("/ws", middleware.AccessRoute(protocol.VNCConnect, "server_id"), middleware.ConnectionContext(g.Runtime, "server_id"), h.VNCWS.Connect)

	connectionRoutes := v1.Group("/connections", g.Execution)
	connectionRoutes.POST("", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Connection.Create)
	connectionRoutes.POST("/:id/heartbeat", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Connection.Heartbeat)
	connectionRoutes.DELETE("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Connection.Close)

	serverRoutes := v1.Group("/servers", g.Execution, g.Audit)
	serverRoutes.GET("", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Server.List)
	serverRoutes.GET("/statistics", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Server.GetStatistics)
	serverRoutes.GET("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Server.GetByID)

	serverRoutes.POST("", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.Server.Create)
	serverRoutes.PATCH("/reorder", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.Server.Reorder)
	serverRoutes.PUT("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.Server.Update)
	serverRoutes.DELETE("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.Server.Delete)

	groupRoutes := v1.Group("/server-groups", g.Execution, g.Audit)
	groupRoutes.GET("", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.ServerGroup.List)
	groupRoutes.POST("", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.ServerGroup.Create)
	groupRoutes.PUT("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.ServerGroup.Update)
	groupRoutes.DELETE("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.ServerGroup.Delete)

	sshRoutes := v1.Group("/ssh", g.Execution)
	// WebSocket 终端
	sshRoutes.GET(
		"/terminal/:server_id",
		middleware.AccessRoute(protocol.TerminalConnect, "server_id"), middleware.ConnectionContext(g.Runtime, "server_id"), h.Terminal.HandleSSH,
	)

	// 会话管理 REST API
	sshRoutes.GET("/sessions", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.SSH.ListSessions)
	sshRoutes.GET("/sessions/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.SSH.GetSession)
	sshRoutes.DELETE("/sessions/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.SSH.CloseSession)
	sshRoutes.GET("/statistics", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.SSH.GetStatistics)

	systemRoutes := v1.Group("/system/:serverId", g.Execution, middleware.ConnectionContext(g.Runtime, "serverId"))
	systemRoutes.GET("/:kind", middleware.AccessRoute(protocol.MonitorRead, "serverId"), h.SystemInfo.Snapshot)

	dockerRoutes := v1.Group("/docker/:serverId", g.Execution, middleware.ConnectionContext(g.Runtime, "serverId"))
	dockerRoutes.GET("/tasks/:taskId", middleware.AccessRoute(protocol.DockerManage, "serverId"), h.Docker.Result)
	dockerRoutes.GET("/containers", middleware.AccessRoute(protocol.DockerRead, "serverId"), h.Docker.ListContainers)
	dockerRoutes.GET("/containers/:id/stats", middleware.AccessRoute(protocol.DockerRead, "serverId"), h.Docker.GetContainerStat)
	dockerRoutes.GET("/containers/:id/logs", middleware.AccessRoute(protocol.DockerRead, "serverId"), h.Docker.GetContainerLogs)
	dockerRoutes.GET("/containers/:id/check-update", middleware.AccessRoute(protocol.DockerRead, "serverId"), h.Docker.CheckContainerImageUpdate)
	dockerRoutes.POST("/containers/:id/start", middleware.AccessRoute(protocol.DockerManage, "serverId"), h.Docker.StartContainer)
	dockerRoutes.POST("/containers/:id/stop", middleware.AccessRoute(protocol.DockerManage, "serverId"), h.Docker.StopContainer)
	dockerRoutes.POST("/containers/:id/restart", middleware.AccessRoute(protocol.DockerManage, "serverId"), h.Docker.RestartContainer)
	dockerRoutes.POST("/containers/:id/pause", middleware.AccessRoute(protocol.DockerManage, "serverId"), h.Docker.PauseContainer)
	dockerRoutes.POST("/containers/:id/unpause", middleware.AccessRoute(protocol.DockerManage, "serverId"), h.Docker.UnpauseContainer)
	dockerRoutes.DELETE("/containers/:id", middleware.AccessRoute(protocol.DockerManage, "serverId"), h.Docker.RemoveContainer)
	dockerRoutes.GET("/images", middleware.AccessRoute(protocol.DockerRead, "serverId"), h.Docker.ListImages)
	dockerRoutes.GET("/system", middleware.AccessRoute(protocol.DockerRead, "serverId"), h.Docker.GetSystemInfo)
	dockerRoutes.GET("/stats", middleware.AccessRoute(protocol.DockerRead, "serverId"), h.Docker.GetStats)
	dockerRoutes.GET("/resources", middleware.AccessRoute(protocol.DockerRead, "serverId"), h.Docker.GetResources)

	monitorRoutes := v1.Group("/monitor", g.Execution, middleware.ConnectionContext(g.Runtime, "server_id"))
	// WebSocket 实时监控 - 使用 server_id 查找活跃会话
	monitorRoutes.GET("/server/:server_id", middleware.AccessRoute(protocol.MonitorRead, "server_id"), h.Monitor.HandleMonitor)

	monitoringRoutes := v1.Group("/monitoring", g.Owner)
	monitoringRoutes.GET("/resources", middleware.OwnerRoute(protocol.WorkspaceRead, ""), h.Monitoring.GetAllResources)
	monitoringRoutes.POST("/datasource/test", middleware.OwnerRoute(protocol.WorkspaceRead, ""), h.Monitoring.TestDataSourceConnection)
}
