package routes

import (
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/shared/protocol"
)

func (r registrar) opsContextRoutes(v1 *middleware.PolicyRoutes) {
	routes := v1.Group("/ops-contexts")
	routes.Use(middleware.AuthMiddleware(r.guards.Owner, r.guards.Tickets, r.guards.Security))
	routes.Use(middleware.AuditLogMiddleware(r.guards.Audit, nil))
	routes.GET("", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.OpsContext.List)
	routes.PUT("", middleware.OwnerRoute(protocol.ResourcesManage, ""), middleware.RequireJSONBody(), r.handlers.OpsContext.Upsert)
	routes.GET("/history", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.OpsContext.History)
	routes.GET("/proposals", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.OpsContext.ListProposals)
	routes.POST("/proposals", middleware.OwnerRoute(protocol.ResourcesManage, ""), middleware.RequireJSONBody(), r.handlers.OpsContext.CreateProposal)
	routes.POST("/proposals/:id/review", middleware.OwnerRoute(protocol.ResourcesManage, ""), r.handlers.OpsContext.ReviewProposal)
	routes.GET("/server/:server_id", middleware.OwnerRoute(protocol.ResourcesManage, "server_id"), r.handlers.OpsContext.GetForServer)
	routes.POST("/server/:server_id/collect", middleware.OwnerRoute(protocol.ResourcesManage, "server_id"), r.handlers.OpsContext.CollectServer)
}
