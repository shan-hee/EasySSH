package routes

import (
	"net/http"
	"time"

	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
	"github.com/gin-gonic/gin"
)

func (r registrar) publicRoutes(v1 *middleware.PolicyRoutes) {
	v1.GET("/runtime", middleware.PublicRoute(), r.handlers.Runtime.GetRuntime)
	v1.GET("/public/branding", middleware.PublicRoute(), r.handlers.SystemConfig.GetPublicBranding)
	v1.GET("/updates/check", middleware.PublicRoute(), r.handlers.UpdateCheck.Check)
	v1.GET("/backup/activation/status/:operationId", middleware.PublicRoute(), r.handlers.InstanceBackup.ActivationStatus)

	v1.GET("/health", middleware.PublicRoute(), r.handlers.Health)

	// Ping 端点（用于延迟测量）
	v1.HEAD("/ping", middleware.PublicRoute(), func(c *gin.Context) {
		c.Status(http.StatusOK)
	})
	v1.GET("/ping", middleware.PublicRoute(), func(c *gin.Context) {
		c.JSON(http.StatusOK, protocol.PingResult{Pong: time.Now().UnixMilli()})
	})
}
