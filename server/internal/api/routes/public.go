package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
)

func (h *Handlers) public(v1 *middleware.PolicyRoutes) {
	v1.GET("/runtime", middleware.PublicRoute(), h.Runtime.GetRuntime)
	v1.GET("/public/branding", middleware.PublicRoute(), h.SystemConfig.GetPublicBranding)
	v1.GET("/updates/check", middleware.PublicRoute(), h.UpdateCheck.Check)
	v1.GET("/backup/activation/status/:operationId", middleware.PublicRoute(), h.InstanceBackup.ActivationStatus)
	v1.GET("/health", middleware.PublicRoute(), h.Runtime.Health)
	v1.HEAD("/ping", middleware.PublicRoute(), h.Runtime.HeadPing)
	v1.GET("/ping", middleware.PublicRoute(), h.Runtime.Ping)
}
