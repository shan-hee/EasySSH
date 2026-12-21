package rest

import (
	"errors"
	"github.com/easyssh/server/internal/domain/operationrecord"
	"github.com/google/uuid"
	"net/http"

	"github.com/easyssh/server/internal/domain/dashboard"
	"github.com/gin-gonic/gin"
)

// DashboardHandler 仪表盘处理器
type DashboardHandler struct{ dashboardService dashboard.Service }

func NewDashboardHandler(service dashboard.Service) *DashboardHandler {
	return &DashboardHandler{dashboardService: service}
}

// GetOverview 获取仪表盘聚合概览
// GET /api/v1/dashboard/overview
func (h *DashboardHandler) GetOverview(c *gin.Context) {
	overview, err := h.dashboardService.GetOverview(c.Request.Context(), c.DefaultQuery("timezone", "UTC"))
	if errors.Is(err, operationrecord.ErrInvalidWindow) {
		RespondError(c, http.StatusBadRequest, "invalid_activity_window", "Use a valid IANA timezone")
		return
	}
	if err != nil {
		accessError(c, err)
		return
	}
	noStoreAccess(c)
	RespondSuccess(c, overview)
}

func (h *DashboardHandler) SetFavorite(c *gin.Context) {
	id, ok := accessID(c, "id")
	if !ok {
		return
	}
	var input struct {
		Favorite *bool `json:"favorite" binding:"required"`
	}
	if !accessBody(c, &input) {
		return
	}
	if err := h.dashboardService.SetFavorite(c.Request.Context(), id, *input.Favorite); err != nil {
		accessError(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

func (h *DashboardHandler) SetDeployment(c *gin.Context) {
	var input struct {
		ServerID *string `json:"server_id" binding:"required"`
	}
	if !accessBody(c, &input) {
		return
	}
	var id *uuid.UUID
	if *input.ServerID != "" {
		parsed, err := uuid.Parse(*input.ServerID)
		if err != nil || parsed == uuid.Nil || parsed.String() != *input.ServerID {
			RespondError(c, http.StatusBadRequest, "invalid_server_id", "Invalid server_id")
			return
		}
		id = &parsed
	}
	if err := h.dashboardService.SetDeployment(c.Request.Context(), id); err != nil {
		accessError(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}
