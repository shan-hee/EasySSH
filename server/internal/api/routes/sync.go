package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (h *Handlers) sync(v1 *middleware.PolicyRoutes, g Guards) {
	// Personal sync authorization is independent of system backup permissions.
	v1.POST("/sync/authorization/start", middleware.PublicRoute(), g.LoginLimit, h.Sync.StartAuthorization)
	v1.POST("/sync/authorization/cancel", middleware.PublicRoute(), g.APILimit, h.Sync.CancelAuthorization)
	v1.POST("/sync/authorization/poll", middleware.PublicRoute(), g.APILimit, h.Sync.PollAuthorization)
	syncRoutes := v1.Group("/sync", g.Owner)
	syncRoutes.GET("/status", middleware.OwnerRoute(protocol.SyncWrite, ""), h.Sync.Status)
	syncRoutes.PUT("/settings", middleware.OwnerRoute(protocol.SyncWrite, ""), h.Sync.SetEnabled)
	syncRoutes.POST("/authorization/deny", middleware.OwnerRoute(protocol.SyncWrite, ""), h.Sync.DenyAuthorization)
	syncRoutes.POST("/authorization/info", middleware.OwnerRoute(protocol.SyncWrite, ""), h.Sync.AuthorizationInfo)
	syncRoutes.POST("/authorization/approve", middleware.OwnerRoute(protocol.SyncWrite, ""), h.Sync.ApproveAuthorization)
	syncRoutes.DELETE("/devices/:id", middleware.OwnerRoute(protocol.SyncWrite, ""), h.Sync.RevokeDevice)
	syncRoutes.PUT("/devices/:id/scopes", middleware.OwnerRoute(protocol.SyncWrite, ""), h.Sync.UpdateDeviceScopes)
	syncRoutes.POST("/vault/fork", middleware.OwnerRoute(protocol.SyncWrite, ""), h.Sync.ForkVaultSession)
	syncRoutes.POST("/resolve", middleware.OwnerRoute(protocol.SyncWrite, ""), h.Sync.Resolve)

	deviceSyncRoutes := v1.Group("/sync/device", h.Sync.DeviceAuth())
	deviceSyncRoutes.GET("", middleware.AccessRoute(protocol.SyncRead, ""), h.Sync.Identity)
	deviceSyncRoutes.POST("/exchange", middleware.AccessRoute(protocol.SyncWrite, ""), h.Sync.Exchange)
	deviceSyncRoutes.POST("/disconnect", middleware.AccessRoute(protocol.SyncWrite, ""), h.Sync.Disconnect)
	deviceSyncRoutes.GET("/vault", middleware.AccessRoute(protocol.SyncRead, ""), h.Sync.VaultList)
	deviceSyncRoutes.GET("/vault/objects/:id", middleware.AccessRoute(protocol.SyncRead, ""), h.Sync.VaultGet)
	deviceSyncRoutes.POST("/vault/objects/:id", middleware.AccessRoute(protocol.SyncWrite, ""), h.Sync.VaultPut)
	deviceSyncRoutes.POST("/vault/documents/:kind/:id", middleware.AccessRoute(protocol.SyncWrite, ""), h.Sync.VaultExchange)

	backupRoutes := v1.Group("/backup", g.Owner)
	backupRoutes.GET("/instances", middleware.OwnerRoute(protocol.BackupManage, ""), h.InstanceBackup.List)
	backupRoutes.POST("/instances", middleware.OwnerRoute(protocol.BackupManage, ""), h.InstanceBackup.Create)
	backupRoutes.POST("/instances/upload", middleware.OwnerRoute(protocol.BackupManage, ""), h.InstanceBackup.Upload)
	backupRoutes.GET("/instances/:id/download", middleware.OwnerRoute(protocol.BackupManage, ""), h.InstanceBackup.Download)
	backupRoutes.DELETE("/instances/:id", middleware.OwnerRoute(protocol.BackupManage, ""), h.InstanceBackup.Delete)
	backupRoutes.POST("/instances/:id/inspect", middleware.OwnerRoute(protocol.BackupManage, ""), h.InstanceBackup.Inspect)
	backupRoutes.POST("/instances/:id/restore", middleware.OwnerRoute(protocol.BackupManage, ""), h.InstanceBackup.Restore)
	backupRoutes.POST("/instances/:id/activate", middleware.OwnerRoute(protocol.BackupManage, ""), h.InstanceBackup.Activate)
	backupRoutes.POST("/activation/rollback", middleware.OwnerRoute(protocol.BackupManage, ""), h.InstanceBackup.Rollback)
}
