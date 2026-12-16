package rest

import (
	"errors"
	"net/http"

	"github.com/easyssh/server/internal/domain/operationrecord"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

type OperationRecordHandler struct {
	service operationrecord.Service
}

func NewOperationRecordHandler(service operationrecord.Service) *OperationRecordHandler {
	return &OperationRecordHandler{service: service}
}

// List 查询当前用户操作记录
// GET /api/v1/operation-records?page=1&page_size=20&type=transfer
func (h *OperationRecordHandler) List(c *gin.Context) {

	req, ok := parseOperationRecordListRequest(c)
	if !ok {
		return
	}

	result, err := h.service.List(c.Request.Context(), req)
	if err != nil {
		RespondError(c, http.StatusInternalServerError, "query_failed", err.Error())
		return
	}

	RespondSuccess(c, result)
}

// GetByID 获取当前用户操作记录详情
// GET /api/v1/operation-records/:id
func (h *OperationRecordHandler) GetByID(c *gin.Context) {

	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		RespondError(c, http.StatusBadRequest, "invalid_id", "Invalid record ID")
		return
	}

	record, err := h.service.GetByID(c.Request.Context(), id)
	if err != nil {
		RespondError(c, http.StatusNotFound, "record_not_found", "Operation record not found")
		return
	}

	RespondSuccess(c, activityRecordResponse(record))
}

// GetStatistics 获取当前用户操作记录统计
// GET /api/v1/operation-records/statistics?days=30&type=connection
func (h *OperationRecordHandler) GetStatistics(c *gin.Context) {

	req, ok := parseOperationRecordStatisticsRequest(c)
	if !ok {
		return
	}

	stats, err := h.service.GetStatistics(c.Request.Context(), req)
	if err != nil {
		RespondError(c, http.StatusInternalServerError, "statistics_failed", err.Error())
		return
	}

	RespondSuccess(c, stats)
}

func parseOperationRecordListRequest(c *gin.Context) (*operationrecord.ListRequest, bool) {
	q, ok := parseActivityListQuery(c)
	if !ok {
		return nil, false
	}
	req := &operationrecord.ListRequest{
		ServerID: q.serverID, StartTime: q.start, EndTime: q.end, Page: q.page, PageSize: q.size,
		Action: c.Query("action"), Source: c.Query("source"), IP: c.Query("ip"),
		Keyword: firstNonEmptyQuery(c, "keyword", "q"), SortBy: c.Query("sort_by"), SortOrder: c.Query("sort_order"),
	}
	setQuerySelection(c, "type", &req.Type, &req.Types)
	setQuerySelection(c, "category", &req.Category, &req.Categories)
	setQuerySelection(c, "status", &req.Status, &req.Statuses)
	return req, true
}

func parseOperationRecordStatisticsRequest(c *gin.Context) (*operationrecord.StatisticsRequest, bool) {
	days, start, end, ok := activityStatisticsWindow(c)
	if !ok {
		return nil, false
	}
	return &operationrecord.StatisticsRequest{
		Type: operationrecord.RecordType(c.Query("type")), Category: operationrecord.Category(c.Query("category")),
		Days: days, StartTime: start, EndTime: end,
	}, true
}

// Overview returns a snapshot-consistent activity page in the requested IANA timezone.
func (h *OperationRecordHandler) Overview(c *gin.Context) {
	var req operationrecord.OverviewRequest
	if err := c.ShouldBindQuery(&req); err != nil {
		RespondError(c, http.StatusBadRequest, "invalid_activity_query", err.Error())
		return
	}
	result, err := h.service.Overview(c.Request.Context(), req)
	if errors.Is(err, operationrecord.ErrInvalidWindow) {
		RespondError(c, http.StatusBadRequest, "invalid_activity_window", "Use today, seven_days or custom with inclusive local dates and an IANA timezone (at most one year)")
		return
	}
	if err != nil {
		accessError(c, err)
		return
	}
	RespondSuccess(c, activityOverviewResponse(result))
}
