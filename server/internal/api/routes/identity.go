package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (h *Handlers) identity(v1 *middleware.PolicyRoutes, g Guards) {
	// Owner bootstrap and sessions are separate from visitor access.
	ownerRoutes := v1.Group("/owner")
	ownerRoutes.GET("/status", middleware.PublicRoute(), h.Owner.Status)
	ownerRoutes.POST("/initialize", middleware.PublicRoute(), g.LoginLimit, middleware.RequireJSONBody(), h.Owner.Initialize)
	ownerRoutes.POST("/login", middleware.PublicRoute(), g.LoginLimit, middleware.RequireJSONBody(), h.Owner.Login)
	ownerRoutes.GET("/csrf", middleware.PublicRoute(), h.Owner.CSRF)
	ownerPrivate := ownerRoutes.Group("", g.Owner, g.Audit)
	ownerPrivate.GET("/profile", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Owner.Profile)
	ownerPrivate.PUT("/profile", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Owner.UpdateProfile)
	ownerPrivate.PUT("/password", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Owner.ChangePassword)
	ownerPrivate.POST("/logout", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Owner.Logout)
	ownerPrivate.POST("/2fa/setup", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Owner.Generate2FA)
	ownerPrivate.POST("/2fa/enable", middleware.OwnerRoute(protocol.OwnerManage, ""), g.TwoFALimit, h.Owner.Enable2FA)
	ownerPrivate.POST("/2fa/disable", middleware.OwnerRoute(protocol.OwnerManage, ""), g.TwoFALimit, h.Owner.Disable2FA)
	ownerPrivate.GET("/sessions", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Owner.ListSessions)
	ownerPrivate.DELETE("/sessions/:session_id", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Owner.RevokeSession)
	ownerPrivate.POST("/sessions/revoke-others", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Owner.RevokeOtherSessions)
	ownerPrivate.PUT("/notifications", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Owner.UpdateNotifications)
	ownerPrivate.PUT("/monitor-datasource", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Owner.UpdateMonitorDataSource)
	ownerPrivate.GET("/ai-config", middleware.OwnerRoute(protocol.OwnerManage, ""), h.AIConfig.Get)
	ownerPrivate.PUT("/ai-config", middleware.OwnerRoute(protocol.OwnerManage, ""), h.AIConfig.Save)
	ownerPrivate.POST("/ai-config/models", middleware.OwnerRoute(protocol.OwnerManage, ""), h.AIConfig.ProbeModels)
	ownerPrivate.DELETE("/ai-config", middleware.OwnerRoute(protocol.OwnerManage, ""), h.AIConfig.Reset)

	grantRoutes := v1.Group("/grants", g.Owner, g.Audit)
	grantRoutes.GET("", middleware.OwnerRoute(protocol.GrantsManage, ""), h.Grant.List)
	grantRoutes.POST("", middleware.OwnerRoute(protocol.GrantsManage, ""), h.Grant.Create)
	grantRoutes.GET("/:id", middleware.OwnerRoute(protocol.GrantsManage, ""), h.Grant.Detail)
	grantRoutes.PUT("/:id", middleware.OwnerRoute(protocol.GrantsManage, ""), h.Grant.Update)
	grantRoutes.DELETE("/:id", middleware.OwnerRoute(protocol.GrantsManage, ""), h.Grant.Revoke)
	grantRoutes.POST("/:id/rotate-secret", middleware.OwnerRoute(protocol.GrantsManage, ""), h.Grant.RotateSecret)
	grantRoutes.POST("/:id/resources/:server_id/confirm", middleware.OwnerRoute(protocol.GrantsManage, ""), h.Grant.ConfirmResource)
	grantRoutes.DELETE("/sessions/:id", middleware.OwnerRoute(protocol.GrantsManage, ""), h.Access.EndSession)

	accessRoutes := v1.Group("/access")
	accessRoutes.POST("/exchanges", middleware.PublicRoute(), g.LoginLimit, h.Access.Exchange)
	accessRoutes.POST("/handoffs/:id/bind", middleware.PublicRoute(), g.LoginLimit, h.Access.BindHandoff)
	accessRoutes.POST("/handoffs/:id/claim", middleware.PublicRoute(), g.LoginLimit, h.Access.ClaimHandoff)
	accessRoutes.POST("/tickets", middleware.AccessRoute(protocol.WorkspaceRead, ""), g.Execution, h.Ticket.CreateTicket)
	visitorRoutes := accessRoutes.Group("", g.Visitor)
	visitorRoutes.GET("/context", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Access.Context)
	visitorRoutes.DELETE("/sessions/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Access.EndSession)
	visitorRoutes.POST("/handoffs", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Access.CreateHandoff)
	visitorRoutes.GET("/handoffs/:id", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Access.HandoffStatus)
	visitorRoutes.POST("/handoffs/:id/approve", middleware.AccessRoute(protocol.WorkspaceRead, ""), h.Access.ApproveHandoff)

	tokenRoutes := v1.Group("/access-tokens", g.Owner)
	tokenRoutes.GET("", middleware.OwnerRoute(protocol.GrantsManage, ""), h.Access.ListTokens)
	tokenRoutes.POST("", middleware.OwnerRoute(protocol.GrantsManage, ""), h.Access.CreateToken)
	tokenRoutes.DELETE("/:id", middleware.OwnerRoute(protocol.GrantsManage, ""), h.Access.RevokeToken)
	tokenRoutes.GET("/:id/secret", middleware.OwnerRoute(protocol.GrantsManage, ""), h.Access.RevealToken)
	tokenRoutes.POST("/:id/rotate", middleware.OwnerRoute(protocol.GrantsManage, ""), h.Access.RotateToken)

	sshKeyRoutes := v1.Group("/ssh-keys", g.Owner, g.Audit)
	sshKeyRoutes.GET("", middleware.OwnerRoute(protocol.CredentialsRead, ""), h.SSHKey.GetSSHKeys)
	sshKeyRoutes.POST("/generate", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.SSHKey.GenerateSSHKey)
	sshKeyRoutes.POST("/import", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.SSHKey.ImportSSHKey)
	sshKeyRoutes.GET("/:id/references", middleware.OwnerRoute(protocol.CredentialsRead, ""), h.SSHKey.GetReferences)
	sshKeyRoutes.PUT("/:id/passphrase", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.SSHKey.SetPassphrase)
	sshKeyRoutes.DELETE("/:id", middleware.OwnerRoute(protocol.ResourcesManage, ""), h.SSHKey.DeleteSSHKey)

	avatarRoutes := v1.Group("/avatar", g.Owner)
	avatarRoutes.POST("/generate", middleware.OwnerRoute(protocol.OwnerManage, ""), h.Avatar.GenerateAvatar)
}
