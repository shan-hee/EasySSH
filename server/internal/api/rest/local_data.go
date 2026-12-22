package rest

import (
	"errors"
	"net/http"
	"os"

	"github.com/easyssh/server/internal/domain/localdata"
	"github.com/easyssh/shared/protocol"
	"github.com/gin-gonic/gin"
)

// LocalDataHandler exposes status, configuration, and manual sync triggers for
// locally synced datasets (GeoIP MMDB, world atlas boundaries, server metadata).
type LocalDataHandler struct {
	service *localdata.Service
}

func NewLocalDataHandler(service *localdata.Service) *LocalDataHandler {
	return &LocalDataHandler{service: service}
}

func wireLocalDataItem(v localdata.DatasetView) protocol.LocalDataItem {
	item := protocol.LocalDataItem{
		ID:                v.ID,
		Status:            protocol.LocalDataStatus(v.Status),
		AutoUpdate:        v.AutoUpdate,
		Schedule:          protocol.LocalDataSchedule(v.Schedule),
		SupportsCustomURL: v.SupportsCustomURL,
		SizeBytes:         v.SizeBytes,
		ItemsUpdated:      v.ItemsUpdated,
		LastSyncedAt:      v.LastSyncedAt,
		LastAttemptAt:     v.LastAttemptAt,
		NextSyncAt:        v.NextSyncAt,
	}
	if v.SourceURL != "" {
		item.SourceURL = &v.SourceURL
	}
	if v.DefaultSourceURL != "" {
		item.DefaultSourceURL = &v.DefaultSourceURL
	}
	if v.Version != "" {
		item.Version = &v.Version
	}
	if v.SHA256 != "" {
		item.Sha256 = &v.SHA256
	}
	if v.LastError != "" {
		item.LastError = &v.LastError
	}
	return item
}

func wireLocalDataOverview(views []localdata.DatasetView) protocol.LocalDataOverview {
	items := make([]protocol.LocalDataItem, len(views))
	for i, view := range views {
		items[i] = wireLocalDataItem(view)
	}
	return protocol.LocalDataOverview{Items: items}
}

func (h *LocalDataHandler) List(c *gin.Context) {
	c.JSON(http.StatusOK, wireLocalDataOverview(h.service.List()))
}

func (h *LocalDataHandler) Patch(c *gin.Context) {
	id := c.Param("id")
	var dto protocol.LocalDataConfigUpdate
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20)
	if err := c.ShouldBindJSON(&dto); err != nil {
		RespondError(c, http.StatusBadRequest, "invalid_request", "Invalid request body")
		return
	}
	patch := localdata.DatasetConfigPatch{
		AutoUpdate: dto.AutoUpdate,
		SourceURL:  dto.SourceURL,
	}
	if dto.Schedule != nil {
		sched := string(*dto.Schedule)
		patch.Schedule = &sched
	}
	view, err := h.service.UpdateConfig(id, patch)
	if err != nil {
		switch {
		case errors.Is(err, localdata.ErrUnknownDataset):
			RespondError(c, http.StatusNotFound, "dataset_not_found", err.Error())
		case errors.Is(err, localdata.ErrInvalidConfig):
			RespondError(c, http.StatusBadRequest, "invalid_config", err.Error())
		default:
			RespondError(c, http.StatusInternalServerError, "save_failed", err.Error())
		}
		return
	}
	c.JSON(http.StatusOK, wireLocalDataItem(view))
}

func (h *LocalDataHandler) SyncOne(c *gin.Context) {
	id := c.Param("id")
	view, err := h.service.SyncOne(c.Request.Context(), id)
	if err != nil {
		switch {
		case errors.Is(err, localdata.ErrUnknownDataset):
			RespondError(c, http.StatusNotFound, "dataset_not_found", err.Error())
		case errors.Is(err, localdata.ErrAlreadySyncing):
			RespondError(c, http.StatusConflict, "dataset_already_syncing", err.Error())
		default:
			// Return the updated item state (with last_error recorded) alongside 502/500?
			// Standard error envelope keeps frontend error handling uniform while state is persisted.
			RespondError(c, http.StatusBadGateway, "local_data_sync_failed", err.Error())
		}
		return
	}
	c.JSON(http.StatusOK, wireLocalDataItem(view))
}

func (h *LocalDataHandler) SyncAll(c *gin.Context) {
	views, err := h.service.SyncAll(c.Request.Context())
	if err != nil {
		RespondError(c, http.StatusBadGateway, "local_data_sync_failed", err.Error())
		return
	}
	c.JSON(http.StatusOK, wireLocalDataOverview(views))
}

// GetWorldData serves the locally synced compact world atlas JSON when present,
// or 204 No Content when not yet synced so the frontend falls back to built-in data.
func (h *LocalDataHandler) GetWorldData(c *gin.Context) {
	data, etag, err := h.service.ReadWorldAtlas()
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			c.Status(http.StatusNoContent)
			return
		}
		RespondError(c, http.StatusInternalServerError, "world_data_read_failed", err.Error())
		return
	}
	if etag != "" {
		quoted := `"` + etag + `"`
		c.Header("ETag", quoted)
		c.Header("Cache-Control", "private, max-age=3600")
		if c.GetHeader("If-None-Match") == quoted {
			c.Status(http.StatusNotModified)
			return
		}
	}
	c.Data(http.StatusOK, "application/json; charset=utf-8", data)
}
