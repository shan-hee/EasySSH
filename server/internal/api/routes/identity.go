package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (r registrar) identityRoutes(v1 *middleware.PolicyRoutes) {
	// Owner bootstrap and sessions are separate from visitor access.
	ownerRoutes := v1.Group("/owner")
	{
		ownerRoutes.GET("/status", middleware.PublicRoute(), r.handlers.Owner.Status)
		ownerRoutes.POST("/initialize", middleware.PublicRoute(), middleware.LoginRateLimitMiddleware(r.guards.Security), middleware.RequireJSONBody(), r.handlers.Owner.Initialize)
		ownerRoutes.POST("/login", middleware.PublicRoute(), middleware.LoginRateLimitMiddleware(r.guards.Security), middleware.RequireJSONBody(), r.handlers.Owner.Login)
		ownerRoutes.GET("/csrf", middleware.PublicRoute(), r.handlers.Owner.CSRF)
		ownerPrivate := ownerRoutes.Group("")
		ownerPrivate.Use(middleware.AuthMiddleware(r.guards.Owner, r.guards.Tickets, r.guards.Security))
		ownerPrivate.Use(middleware.AuditLogMiddleware(r.guards.Audit, nil))
		ownerPrivate.GET("/profile", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Owner.Profile)
		ownerPrivate.PUT("/profile", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Owner.UpdateProfile)
		ownerPrivate.PUT("/password", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Owner.ChangePassword)
		ownerPrivate.POST("/logout", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Owner.Logout)
		ownerPrivate.POST("/2fa/setup", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Owner.Generate2FA)
		ownerPrivate.POST("/2fa/enable", middleware.OwnerRoute(protocol.OwnerManage, ""), middleware.TwoFARateLimitMiddleware(r.guards.Security), r.handlers.Owner.Enable2FA)
		ownerPrivate.POST("/2fa/disable", middleware.OwnerRoute(protocol.OwnerManage, ""), middleware.TwoFARateLimitMiddleware(r.guards.Security), r.handlers.Owner.Disable2FA)
		ownerPrivate.GET("/sessions", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Owner.ListSessions)
		ownerPrivate.DELETE("/sessions/:session_id", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Owner.RevokeSession)
		ownerPrivate.POST("/sessions/revoke-others", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Owner.RevokeOtherSessions)
		ownerPrivate.PUT("/notifications", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Owner.UpdateNotifications)
		ownerPrivate.PUT("/monitor-datasource", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Owner.UpdateMonitorDataSource)
		ownerPrivate.GET("/ai-config", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.AIConfig.Get)
		ownerPrivate.PUT("/ai-config", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.AIConfig.Save)
		ownerPrivate.POST("/ai-config/models", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.AIConfig.ProbeModels)
		ownerPrivate.DELETE("/ai-config", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.AIConfig.Reset)
	}
	grantRoutes := v1.Group("/grants", middleware.AuthMiddleware(r.guards.Owner, r.guards.Tickets, r.guards.Security))
	grantRoutes.Use(middleware.AuditLogMiddleware(r.guards.Audit, nil))
	grantRoutes.GET("", middleware.OwnerRoute(protocol.GrantsManage, ""), r.handlers.Grant.List)
	grantRoutes.POST("", middleware.OwnerRoute(protocol.GrantsManage, ""), r.handlers.Grant.Create)
	grantRoutes.GET("/:id", middleware.OwnerRoute(protocol.GrantsManage, ""), r.handlers.Grant.Detail)
	grantRoutes.PUT("/:id", middleware.OwnerRoute(protocol.GrantsManage, ""), r.handlers.Grant.Update)
	grantRoutes.DELETE("/:id", middleware.OwnerRoute(protocol.GrantsManage, ""), r.handlers.Grant.Revoke)
	grantRoutes.POST("/:id/rotate-secret", middleware.OwnerRoute(protocol.GrantsManage, ""), r.handlers.Grant.RotateSecret)
	grantRoutes.POST("/:id/resources/:server_id/confirm", middleware.OwnerRoute(protocol.GrantsManage, ""), r.handlers.Grant.ConfirmResource)
	grantRoutes.DELETE("/sessions/:id", middleware.OwnerRoute(protocol.GrantsManage, ""), r.handlers.Access.EndSession)

	accessRoutes := v1.Group("/access")
	accessRoutes.POST("/exchanges", middleware.PublicRoute(), middleware.LoginRateLimitMiddleware(r.guards.Security), r.handlers.Access.Exchange)
	accessRoutes.POST("/handoffs/:id/bind", middleware.PublicRoute(), middleware.LoginRateLimitMiddleware(r.guards.Security), r.handlers.Access.BindHandoff)
	accessRoutes.POST("/handoffs/:id/claim", middleware.PublicRoute(), middleware.LoginRateLimitMiddleware(r.guards.Security), r.handlers.Access.ClaimHandoff)
	visitorRoutes := accessRoutes.Group("", r.handlers.Access.Authenticate())
	visitorRoutes.GET("/context", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Access.Context)
	visitorRoutes.DELETE("/sessions/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Access.EndSession)
	visitorRoutes.POST("/handoffs", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Access.CreateHandoff)
	visitorRoutes.GET("/handoffs/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Access.HandoffStatus)
	visitorRoutes.POST("/handoffs/:id/approve", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.handlers.Access.ApproveHandoff)

	tokenRoutes := v1.Group("/access-tokens", middleware.AuthMiddleware(r.guards.Owner, r.guards.Tickets, r.guards.Security))
	tokenRoutes.GET("", middleware.OwnerRoute(protocol.GrantsManage, ""), r.handlers.Access.ListTokens)
	tokenRoutes.POST("", middleware.OwnerRoute(protocol.GrantsManage, ""), r.handlers.Access.CreateToken)
	tokenRoutes.DELETE("/:id", middleware.OwnerRoute(protocol.GrantsManage, ""), r.handlers.Access.RevokeToken)
	tokenRoutes.GET("/:id/secret", middleware.OwnerRoute(protocol.GrantsManage, ""), r.handlers.Access.RevealToken)
	tokenRoutes.POST("/:id/rotate", middleware.OwnerRoute(protocol.GrantsManage, ""), r.handlers.Access.RotateToken)

	accessRoutes.POST("/tickets", middleware.AccessRoute(protocol.WorkspaceRead, ""), r.executionAuth, r.handlers.Ticket.CreateTicket)

	// SSH密钥路由（需要认证）
	sshKeyRoutes := v1.Group("/ssh-keys")
	sshKeyRoutes.Use(middleware.AuthMiddleware(r.guards.Owner, r.guards.Tickets, r.guards.Security))
	sshKeyRoutes.Use(middleware.AuditLogMiddleware(r.guards.Audit, nil))
	{
		sshKeyRoutes.GET("", middleware.OwnerRoute(protocol.CredentialsRead, ""), r.handlers.SSHKey.GetSSHKeys)               // 获取密钥列表
		sshKeyRoutes.POST("/generate", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.SSHKey.GenerateSSHKey) // 生成密钥
		sshKeyRoutes.POST("/import", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.SSHKey.ImportSSHKey)     // 导入密钥
		sshKeyRoutes.GET("/:id/references", middleware.OwnerRoute(protocol.CredentialsRead, ""), r.handlers.SSHKey.GetReferences)
		sshKeyRoutes.PUT("/:id/passphrase", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.SSHKey.SetPassphrase)
		sshKeyRoutes.DELETE("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.SSHKey.DeleteSSHKey) // 删除密钥
	}

	// 头像生成路由（需要认证）
	avatarRoutes := v1.Group("/avatar")
	avatarRoutes.Use(middleware.AuthMiddleware(r.guards.Owner, r.guards.Tickets, r.guards.Security))
	{
		avatarRoutes.POST("/generate", middleware.OwnerRoute(protocol.OwnerManage, ""), r.handlers.Avatar.GenerateAvatar) // 生成头像
	}
}
