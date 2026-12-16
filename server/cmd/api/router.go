package main

import (
	"fmt"

	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/server/internal/api/routes"
	"github.com/easyssh/server/internal/api/staticfiles"
	"github.com/easyssh/server/internal/domain/security"
	"github.com/easyssh/server/internal/infra/config"
	"github.com/gin-gonic/gin"
)

// Keep global middleware, the complete route-policy audit and the optional
// static fallback together, separate from service construction.
func newRouter(cfg *config.Config, securityService security.Service, trustedProxies []string, maxUploadMB int, handlers routes.Handlers, guards routes.Guards) (*gin.Engine, error) {
	r := gin.New()
	if err := r.SetTrustedProxies(trustedProxies); err != nil {
		return nil, fmt.Errorf("configure trusted proxies: %w", err)
	}
	r.MaxMultipartMemory = int64(maxUploadMB) << 20
	r.Use(middleware.Recovery(), middleware.Logger(), middleware.RequestID())
	r.Use(middleware.SecurityConfigCache(securityService))
	r.Use(middleware.SecurityHeaders(cfg.Server.Env != "production"))
	r.Use(middleware.CORS(cfg, securityService))
	r.Use(middleware.OptionalIPWhitelistMiddleware(securityService))

	v1 := middleware.NewPolicyRoutes(r.Group("/api/v1"))
	handlers.Register(v1, guards)
	staticfiles.Mount(r, "./static")
	if err := v1.Audit(r.Routes()); err != nil {
		return nil, err
	}
	return r, nil
}
