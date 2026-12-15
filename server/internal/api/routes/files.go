package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (r registrar) fileRoutes(v1 *middleware.PolicyRoutes) {
	// SFTP 路由（需要认证）
	sftpRoutes := v1.Group("/sftp/:server_id")
	sftpRoutes.Use(r.executionAuth, middleware.ConnectionContext(r.guards.Runtime, "server_id"))
	{
		// 文件浏览
		sftpRoutes.GET("/list", middleware.AccessRoute(protocol.FilesList, "server_id"), r.handlers.SFTP.ListDirectory)
		sftpRoutes.GET("/stat", middleware.AccessRoute(protocol.FilesList, "server_id"), r.handlers.SFTP.GetFileInfo)
		sftpRoutes.GET("/disk-usage", middleware.AccessRoute(protocol.FilesList, "server_id"), r.handlers.SFTP.GetDiskUsage)
		sftpRoutes.POST("/auth", middleware.OwnerRoute(protocol.FilesList, "server_id"), r.handlers.SFTP.Authenticate)
		sftpRoutes.GET("/auth/ws", middleware.AccessRoute(protocol.FilesList, "server_id"), r.handlers.SFTPAuthWS.HandleAuthWebSocket)

		// 文件传输

		// 文件操作
		sftpRoutes.POST("/mkdir", middleware.AccessRoute(protocol.FilesWrite, "server_id"), r.handlers.SFTP.CreateDirectory)
		sftpRoutes.DELETE("/delete", middleware.AccessRoute(protocol.FilesDelete, "server_id"), r.handlers.SFTP.Delete)
		sftpRoutes.POST("/delete-paths", middleware.AccessRoute(protocol.FilesDelete, "server_id"), r.handlers.SFTP.DeletePaths)
		sftpRoutes.POST("/rename", middleware.AccessRoute(protocol.FilesWrite, "server_id"), r.handlers.SFTP.Rename)
		sftpRoutes.POST("/chmod", middleware.AccessRoute(protocol.FilesWrite, "server_id"), r.handlers.SFTP.Chmod)

		// 批量操作
		sftpRoutes.POST("/batch-delete", middleware.AccessRoute(protocol.FilesDelete, "server_id"), r.handlers.SFTP.BatchDelete)

		// 文件内容
		sftpRoutes.GET("/read", middleware.AccessRoute(protocol.FilesRead, "server_id"), r.handlers.SFTP.ReadFile)
		sftpRoutes.POST("/write", middleware.AccessRoute(protocol.FilesWrite, "server_id"), r.handlers.SFTP.WriteFile)

		// 连接管理

	}

	// SFTP 连接池统计路由（需要认证）
	sftpPoolRoutes := v1.Group("/sftp/pool")
	sftpPoolRoutes.Use(middleware.AuthMiddleware(r.guards.Owner, r.guards.Tickets, r.guards.Security))
	{
		sftpPoolRoutes.GET("/stats", middleware.OwnerRoute(protocol.WorkspaceRead, ""), r.handlers.SFTP.GetPoolStats) // 连接池统计
	}

	// 后台文件传输任务路由（需要认证）
	transferJobRoutes := v1.Group("/transfer-jobs")
	transferJobRoutes.Use(r.executionAuth)
	{
		transferJobRoutes.GET("", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.TransferJob.List)
		transferJobRoutes.GET("/statistics", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.TransferJob.GetStatistics)
		transferJobRoutes.POST("/sftp/upload", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.TransferJob.CreateUpload)
		transferJobRoutes.PUT("/:id/input", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.TransferJob.UploadContent)
		transferJobRoutes.POST("/sftp/relay", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.TransferJob.CreateRelay)
		transferJobRoutes.POST("/sftp/download", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.TransferJob.CreateDownload)
		transferJobRoutes.GET("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.TransferJob.GetByID)
		transferJobRoutes.POST("/:id/cancel", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.TransferJob.Cancel)
		transferJobRoutes.DELETE("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.TransferJob.Delete)
		transferJobRoutes.GET("/:id/artifact", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.TransferJob.DownloadArtifact)
	}

	contentRoutes := v1.Group("/content")
	contentRoutes.Use(r.executionAuth)
	{
		contentRoutes.GET("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Content.Reference)
		contentRoutes.GET("/:id/bytes", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Content.Read)
	}
}
