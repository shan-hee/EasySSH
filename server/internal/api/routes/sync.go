package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (r registrar) syncRoutes(v1 *middleware.PolicyRoutes) {
	// Personal sync authorization is independent of system backup permissions.
	v1.POST("/sync/authorization/start", middleware.PublicRoute(), middleware.LoginRateLimitMiddleware(r.guards.Security), r.handlers.Sync.StartAuthorization)
	v1.POST("/sync/authorization/cancel", middleware.PublicRoute(), middleware.APIRateLimitMiddleware(r.guards.Security), r.handlers.Sync.CancelAuthorization)
	v1.POST("/sync/authorization/poll", middleware.PublicRoute(), middleware.APIRateLimitMiddleware(r.guards.Security), r.handlers.Sync.PollAuthorization)
	syncRoutes := v1.Group("/sync")
	syncRoutes.Use(middleware.AuthMiddleware(r.guards.Owner, r.guards.Tickets, r.guards.Security))

	{
		syncRoutes.GET("/status", middleware.OwnerRoute(protocol.SyncWrite, ""), r.handlers.Sync.Status)
		syncRoutes.PUT("/settings", middleware.OwnerRoute(protocol.SyncWrite, ""), r.handlers.Sync.SetEnabled)
		syncRoutes.POST("/authorization/deny", middleware.OwnerRoute(protocol.SyncWrite, ""), r.handlers.Sync.DenyAuthorization)
		syncRoutes.POST("/authorization/info", middleware.OwnerRoute(protocol.SyncWrite, ""), r.handlers.Sync.AuthorizationInfo)
		syncRoutes.POST("/authorization/approve", middleware.OwnerRoute(protocol.SyncWrite, ""), r.handlers.Sync.ApproveAuthorization)
		syncRoutes.DELETE("/devices/:id", middleware.OwnerRoute(protocol.SyncWrite, ""), r.handlers.Sync.RevokeDevice)
		syncRoutes.PUT("/devices/:id/scopes", middleware.OwnerRoute(protocol.SyncWrite, ""), r.handlers.Sync.UpdateDeviceScopes)
		syncRoutes.POST("/vault/fork", middleware.OwnerRoute(protocol.SyncWrite, ""), r.handlers.Sync.ForkVaultSession)
		syncRoutes.POST("/resolve", middleware.OwnerRoute(protocol.SyncWrite, ""), r.handlers.Sync.Resolve)
	}
	deviceSyncRoutes := v1.Group("/sync/device")
	deviceSyncRoutes.Use(r.handlers.Sync.DeviceAuth())
	{
		deviceSyncRoutes.GET("", middleware.AccessRoute(protocol.SyncRead, ""), r.handlers.Sync.Identity)
		deviceSyncRoutes.POST("/exchange", middleware.AccessRoute(protocol.SyncWrite, ""), r.handlers.Sync.Exchange)
		deviceSyncRoutes.POST("/disconnect", middleware.AccessRoute(protocol.SyncWrite, ""), r.handlers.Sync.Disconnect)
		deviceSyncRoutes.GET("/vault", middleware.AccessRoute(protocol.SyncRead, ""), r.handlers.Sync.VaultList)
		deviceSyncRoutes.GET("/vault/objects/:id", middleware.AccessRoute(protocol.SyncRead, ""), r.handlers.Sync.VaultGet)
		deviceSyncRoutes.POST("/vault/objects/:id", middleware.AccessRoute(protocol.SyncWrite, ""), r.handlers.Sync.VaultPut)
		deviceSyncRoutes.POST("/vault/documents/:kind/:id", middleware.AccessRoute(protocol.SyncWrite, ""), r.handlers.Sync.VaultExchange)
	}
	backupRoutes := v1.Group("/backup")
	backupRoutes.Use(middleware.AuthMiddleware(r.guards.Owner, r.guards.Tickets, r.guards.Security))
	{
		backupRoutes.GET("/instances", middleware.OwnerRoute(protocol.BackupManage, ""), r.handlers.InstanceBackup.List)
		backupRoutes.POST("/instances", middleware.OwnerRoute(protocol.BackupManage, ""), r.handlers.InstanceBackup.Create)
		backupRoutes.POST("/instances/upload", middleware.OwnerRoute(protocol.BackupManage, ""), r.handlers.InstanceBackup.Upload)
		backupRoutes.GET("/instances/:id/download", middleware.OwnerRoute(protocol.BackupManage, ""), r.handlers.InstanceBackup.Download)
		backupRoutes.DELETE("/instances/:id", middleware.OwnerRoute(protocol.BackupManage, ""), r.handlers.InstanceBackup.Delete)
		backupRoutes.POST("/instances/:id/inspect", middleware.OwnerRoute(protocol.BackupManage, ""), r.handlers.InstanceBackup.Inspect)
		backupRoutes.POST("/instances/:id/restore", middleware.OwnerRoute(protocol.BackupManage, ""), r.handlers.InstanceBackup.Restore)
		backupRoutes.POST("/instances/:id/activate", middleware.OwnerRoute(protocol.BackupManage, ""), r.handlers.InstanceBackup.Activate)
		backupRoutes.POST("/activation/rollback", middleware.OwnerRoute(protocol.BackupManage, ""), r.handlers.InstanceBackup.Rollback)
	}
}
