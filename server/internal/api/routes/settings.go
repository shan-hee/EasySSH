package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (r registrar) settingsRoutes(v1 *middleware.PolicyRoutes) {
	// 系统设置路由（需要认证）
	settingsGroup := v1.Group("/settings")
	settingsGroup.Use(middleware.AuthMiddleware(r.guards.Owner, r.guards.Tickets, r.guards.Security))
	settingsGroup.Use(middleware.AuditLogMiddleware(r.guards.Audit, nil))
	{
		// 系统配置
		settingsGroup.GET("/system", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.SystemConfig.GetSystemConfig)
		// 系统配置 - 分组部分更新
		settingsGroup.PATCH("/system/basic", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.SystemConfig.PatchBasicInfo)
		settingsGroup.PATCH("/system/file-transfer", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.SystemConfig.PatchFileTransferConfig)
		settingsGroup.GET("/system/scheduled-tasks", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.SystemConfig.GetScheduledTaskConfig)
		settingsGroup.PATCH("/system/scheduled-tasks", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.SystemConfig.PatchScheduledTaskConfig)
		settingsGroup.GET("/system/ai-context", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.AIContext.Get)
		settingsGroup.PATCH("/system/ai-context", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.AIContext.Patch)
		settingsGroup.GET("/system/retention", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Retention.Get)
		settingsGroup.PATCH("/system/retention", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Retention.Patch)
		settingsGroup.POST("/system/retention/run", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Retention.Run)
		settingsGroup.GET("/system/local-data", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.LocalData.List)
		settingsGroup.POST("/system/local-data/sync", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.LocalData.SyncAll)
		settingsGroup.PATCH("/system/local-data/:id", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.LocalData.Patch)
		settingsGroup.POST("/system/local-data/:id/sync", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.LocalData.SyncOne)
		settingsGroup.GET("/recycle-bin", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Retention.ListRecycleBin)
		settingsGroup.POST("/recycle-bin/:id/restore", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Retention.RestoreRecycleBinEntry)
		settingsGroup.DELETE("/recycle-bin/:id", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Retention.DeleteRecycleBinEntry)

		settingsGroup.GET("/workspace", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Security.GetWorkspaceConfig)
		settingsGroup.POST("/workspace", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Security.SaveWorkspaceConfig)
		settingsGroup.GET("/login-session", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Security.GetLoginSessionConfig)
		settingsGroup.POST("/login-session", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Security.SaveLoginSessionConfig)
		settingsGroup.GET("/login-security", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Security.GetLoginSecurityConfig)
		settingsGroup.POST("/login-security", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Security.SaveLoginSecurityConfig)
		settingsGroup.GET("/web-security", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Security.GetWebSecurityConfig)
		settingsGroup.POST("/web-security", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Security.SaveWebSecurityConfig)
		settingsGroup.GET("/cors", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Security.GetCORSConfig)
		settingsGroup.POST("/cors", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Security.SaveCORSConfig)

		// IP访问控制配置
		settingsGroup.GET("/access-control", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Security.GetAccessControlConfig)
		settingsGroup.POST("/access-control", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Security.SaveAccessControlConfig)

		// 通知配置 - 统一接口
		settingsGroup.GET("/notifications", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.NotificationConfig.GetAllNotificationConfig)
		settingsGroup.POST("/notifications", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.NotificationConfig.SaveAllNotificationConfig)

		// 通知配置 - SMTP
		settingsGroup.GET("/smtp", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.NotificationConfig.GetSMTPConfig)
		settingsGroup.POST("/smtp", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.NotificationConfig.SaveSMTPConfig)
		settingsGroup.POST("/smtp/test", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.NotificationConfig.TestSMTPConnection)

		// 通知配置 - Webhook
		settingsGroup.GET("/webhook", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.NotificationConfig.GetWebhookConfig)
		settingsGroup.POST("/webhook", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.NotificationConfig.SaveWebhookConfig)
		settingsGroup.POST("/webhook/test", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.NotificationConfig.TestWebhookConnection)

		// 通知配置 - 钉钉
		settingsGroup.GET("/dingtalk", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.NotificationConfig.GetDingTalkConfig)
		settingsGroup.POST("/dingtalk", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.NotificationConfig.SaveDingTalkConfig)
		settingsGroup.POST("/dingtalk/test", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.NotificationConfig.TestDingTalkConnection)

		// 通知配置 - 企业微信
		settingsGroup.GET("/wecom", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.NotificationConfig.GetWeComConfig)
		settingsGroup.POST("/wecom", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.NotificationConfig.SaveWeComConfig)
		settingsGroup.POST("/wecom/test", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.NotificationConfig.TestWeComConnection)

	}
}
