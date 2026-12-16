package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (h *Handlers) settings(v1 *middleware.PolicyRoutes, g Guards) {
	settingsGroup := v1.Group("/settings", g.Owner, g.Audit)
	// 系统配置
	settingsGroup.GET("/system", middleware.OwnerRoute(protocol.OwnerManage, ""), h.SystemConfig.GetSystemConfig)
	// 系统配置 - 分组部分更新
	settingsGroup.PATCH("/system/basic", middleware.OwnerRoute(protocol.OwnerManage, ""), h.SystemConfig.PatchBasicInfo)
	settingsGroup.PATCH("/system/file-transfer", middleware.OwnerRoute(protocol.OwnerManage, ""), h.SystemConfig.PatchFileTransferConfig)
	settingsGroup.GET("/system/scheduled-tasks", middleware.OwnerRoute(protocol.OwnerManage, ""), h.SystemConfig.GetScheduledTaskConfig)
	settingsGroup.PATCH("/system/scheduled-tasks", middleware.OwnerRoute(protocol.OwnerManage, ""), h.SystemConfig.PatchScheduledTaskConfig)
	settingsGroup.GET("/system/ai-context", middleware.OwnerRoute(protocol.OwnerManage, ""), h.AIContext.Get)
	settingsGroup.PATCH("/system/ai-context", middleware.OwnerRoute(protocol.OwnerManage, ""), h.AIContext.Patch)
	settingsGroup.GET("/system/retention", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Retention.Get)
	settingsGroup.PATCH("/system/retention", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Retention.Patch)
	settingsGroup.POST("/system/retention/run", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Retention.Run)
	settingsGroup.GET("/recycle-bin", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Retention.ListRecycleBin)
	settingsGroup.POST("/recycle-bin/:id/restore", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Retention.RestoreRecycleBinEntry)
	settingsGroup.DELETE("/recycle-bin/:id", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Retention.DeleteRecycleBinEntry)

	settingsGroup.GET("/workspace", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Security.GetWorkspaceConfig)
	settingsGroup.POST("/workspace", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Security.SaveWorkspaceConfig)
	settingsGroup.GET("/login-session", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Security.GetLoginSessionConfig)
	settingsGroup.POST("/login-session", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Security.SaveLoginSessionConfig)
	settingsGroup.GET("/login-security", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Security.GetLoginSecurityConfig)
	settingsGroup.POST("/login-security", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Security.SaveLoginSecurityConfig)
	settingsGroup.GET("/web-security", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Security.GetWebSecurityConfig)
	settingsGroup.POST("/web-security", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Security.SaveWebSecurityConfig)
	settingsGroup.GET("/cors", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Security.GetCORSConfig)
	settingsGroup.POST("/cors", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Security.SaveCORSConfig)

	// IP访问控制配置
	settingsGroup.GET("/access-control", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Security.GetAccessControlConfig)
	settingsGroup.POST("/access-control", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Security.SaveAccessControlConfig)

	// 通知配置 - 统一接口
	settingsGroup.GET("/notifications", middleware.OwnerRoute(protocol.OwnerManage, ""), h.NotificationConfig.GetAllNotificationConfig)
	settingsGroup.POST("/notifications", middleware.OwnerRoute(protocol.OwnerManage, ""), h.NotificationConfig.SaveAllNotificationConfig)

	// 通知配置 - SMTP
	settingsGroup.GET("/smtp", middleware.OwnerRoute(protocol.OwnerManage, ""), h.NotificationConfig.GetSMTPConfig)
	settingsGroup.POST("/smtp", middleware.OwnerRoute(protocol.OwnerManage, ""), h.NotificationConfig.SaveSMTPConfig)
	settingsGroup.POST("/smtp/test", middleware.OwnerRoute(protocol.OwnerManage, ""), h.NotificationConfig.TestSMTPConnection)

	// 通知配置 - Webhook
	settingsGroup.GET("/webhook", middleware.OwnerRoute(protocol.OwnerManage, ""), h.NotificationConfig.GetWebhookConfig)
	settingsGroup.POST("/webhook", middleware.OwnerRoute(protocol.OwnerManage, ""), h.NotificationConfig.SaveWebhookConfig)
	settingsGroup.POST("/webhook/test", middleware.OwnerRoute(protocol.OwnerManage, ""), h.NotificationConfig.TestWebhookConnection)

	// 通知配置 - 钉钉
	settingsGroup.GET("/dingtalk", middleware.OwnerRoute(protocol.OwnerManage, ""), h.NotificationConfig.GetDingTalkConfig)
	settingsGroup.POST("/dingtalk", middleware.OwnerRoute(protocol.OwnerManage, ""), h.NotificationConfig.SaveDingTalkConfig)
	settingsGroup.POST("/dingtalk/test", middleware.OwnerRoute(protocol.OwnerManage, ""), h.NotificationConfig.TestDingTalkConnection)

	// 通知配置 - 企业微信
	settingsGroup.GET("/wecom", middleware.OwnerRoute(protocol.OwnerManage, ""), h.NotificationConfig.GetWeComConfig)
	settingsGroup.POST("/wecom", middleware.OwnerRoute(protocol.OwnerManage, ""), h.NotificationConfig.SaveWeComConfig)
	settingsGroup.POST("/wecom/test", middleware.OwnerRoute(protocol.OwnerManage, ""), h.NotificationConfig.TestWeComConnection)
}
