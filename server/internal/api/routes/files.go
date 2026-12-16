package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (h *Handlers) files(v1 *middleware.PolicyRoutes, g Guards) {
	sftpRoutes := v1.Group("/sftp/:server_id", g.Execution, middleware.ConnectionContext(g.Runtime, "server_id"))
	// 文件浏览
	sftpRoutes.GET("/list", middleware.AccessRoute(protocol.FilesList, "server_id"), h.SFTP.ListDirectory)
	sftpRoutes.GET("/stat", middleware.AccessRoute(protocol.FilesList, "server_id"), h.SFTP.GetFileInfo)
	sftpRoutes.GET("/disk-usage", middleware.AccessRoute(protocol.FilesList, "server_id"), h.SFTP.GetDiskUsage)
	sftpRoutes.POST("/auth", middleware.OwnerRoute(protocol.FilesList, "server_id"), h.SFTP.Authenticate)
	sftpRoutes.GET("/auth/ws", middleware.AccessRoute(protocol.FilesList, "server_id"), h.SFTPAuthWS.HandleAuthWebSocket)

	// 文件操作
	sftpRoutes.POST("/mkdir", middleware.AccessRoute(protocol.FilesWrite, "server_id"), h.SFTP.CreateDirectory)
	sftpRoutes.DELETE("/delete", middleware.AccessRoute(protocol.FilesDelete, "server_id"), h.SFTP.Delete)
	sftpRoutes.POST("/delete-paths", middleware.AccessRoute(protocol.FilesDelete, "server_id"), h.SFTP.DeletePaths)
	sftpRoutes.POST("/rename", middleware.AccessRoute(protocol.FilesWrite, "server_id"), h.SFTP.Rename)
	sftpRoutes.POST("/chmod", middleware.AccessRoute(protocol.FilesWrite, "server_id"), h.SFTP.Chmod)

	// 批量操作
	sftpRoutes.POST("/batch-delete", middleware.AccessRoute(protocol.FilesDelete, "server_id"), h.SFTP.BatchDelete)

	// 文件内容
	sftpRoutes.GET("/read", middleware.AccessRoute(protocol.FilesRead, "server_id"), h.SFTP.ReadFile)
	sftpRoutes.POST("/write", middleware.AccessRoute(protocol.FilesWrite, "server_id"), h.SFTP.WriteFile)

	sftpPoolRoutes := v1.Group("/sftp/pool", g.Owner)
	sftpPoolRoutes.GET("/stats", middleware.OwnerRoute(protocol.WorkspaceRead, ""), h.SFTP.GetPoolStats)

	transferJobRoutes := v1.Group("/transfer-jobs", g.Execution)
	transferJobRoutes.GET("", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.TransferJob.List)
	transferJobRoutes.GET("/statistics", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.TransferJob.GetStatistics)
	transferJobRoutes.POST("/sftp/upload", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.TransferJob.CreateUpload)
	transferJobRoutes.PUT("/:id/input", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.TransferJob.UploadContent)
	transferJobRoutes.POST("/sftp/relay", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.TransferJob.CreateRelay)
	transferJobRoutes.POST("/sftp/download", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.TransferJob.CreateDownload)
	transferJobRoutes.GET("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.TransferJob.GetByID)
	transferJobRoutes.POST("/:id/cancel", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.TransferJob.Cancel)
	transferJobRoutes.DELETE("/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.TransferJob.Delete)
	transferJobRoutes.GET("/:id/artifact", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.TransferJob.DownloadArtifact)
}
