package rest

import (
	"errors"
	"github.com/easyssh/server/internal/domain/operationrecord"
	"github.com/google/uuid"
	"net/http"
	"strings"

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

func (h *DashboardHandler) SetDeploymentLocation(c *gin.Context) {
	var input struct {
		Mode        string   `json:"mode" binding:"required"`
		Latitude    *float64 `json:"latitude"`
		Longitude   *float64 `json:"longitude"`
		CountryCode string   `json:"country_code"`
	}
	if !accessBody(c, &input) {
		return
	}
	input.Mode = strings.ToLower(strings.TrimSpace(input.Mode))
	if input.Mode != "auto" && input.Mode != "manual" {
		RespondError(c, http.StatusBadRequest, "invalid_deployment_location_mode", "mode must be auto or manual")
		return
	}
	if input.Mode == "manual" && (input.Latitude == nil || input.Longitude == nil) {
		RespondError(c, http.StatusBadRequest, "invalid_deployment_coordinates", "manual deployment location requires latitude and longitude")
		return
	}
	if input.Mode == "manual" && (*input.Latitude < -90 || *input.Latitude > 90 || *input.Longitude < -180 || *input.Longitude > 180) {
		RespondError(c, http.StatusBadRequest, "invalid_deployment_coordinates", "deployment coordinates are outside the valid range")
		return
	}
	input.CountryCode = strings.ToUpper(strings.TrimSpace(input.CountryCode))
	if input.CountryCode != "" && len(input.CountryCode) != 2 {
		RespondError(c, http.StatusBadRequest, "invalid_deployment_country_code", "country_code must be an ISO alpha-2 code")
		return
	}
	if err := h.dashboardService.SetDeploymentLocation(c.Request.Context(), input.Mode, input.Latitude, input.Longitude, input.CountryCode); err != nil {
		accessError(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}
