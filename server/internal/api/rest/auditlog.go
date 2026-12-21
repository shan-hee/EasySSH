package rest

import (
	"net/http"

	"github.com/easyssh/server/internal/domain/auditlog"
	"github.com/easyssh/shared/protocol"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

// AuditLogHandler 审计日志处理器
type AuditLogHandler struct {
	auditService auditlog.Service
}

// NewAuditLogHandler 创建审计日志处理器
func NewAuditLogHandler(auditService auditlog.Service) *AuditLogHandler {
	return &AuditLogHandler{
		auditService: auditService,
	}
}

// ListAll 查询全部日志列表（由 audit:view 策略授权）
// GET /api/v1/logs?page=1&page_size=20&category=activity
func (h *AuditLogHandler) ListAll(c *gin.Context) {
	req, ok := parseAuditLogListRequest(c)
	if !ok {
		return
	}

	logs, total, err := h.auditService.List(c.Request.Context(), req)
	if err != nil {
		RespondError(c, http.StatusInternalServerError, "query_failed", err.Error())
		return
	}

	respondLogList(c, logs, total, req)
}

// GetAnyByID 获取单条日志（由 audit:view 策略授权）
// GET /api/v1/logs/:id
func (h *AuditLogHandler) GetAnyByID(c *gin.Context) {
	log, ok := h.getLogByID(c)
	if !ok {
		return
	}

	RespondSuccess(c, protocol.AuditLogDetail{
		ID: log.ID, Actor: log.Actor, Username: log.Username, ServerID: log.ServerID,
		Type: log.Type, Action: string(log.Action), Category: string(log.Category),
		Resource: log.Resource, Source: log.Source, Status: string(log.Status),
		IP: log.IP, UserAgent: log.UserAgent, Details: log.Details, DetailContent: log.DetailContent, TaskContent: log.TaskContent,
		ErrorMsg: log.ErrorMsg, Duration: log.Duration, CreatedAt: log.CreatedAt,
	})
}

// GetAllStatistics 获取全部日志统计（由 audit:view 策略授权）
// GET /api/v1/logs/statistics?days=30&category=activity
func (h *AuditLogHandler) GetAllStatistics(c *gin.Context) {
	req, ok := parseAuditLogStatisticsRequest(c)
	if !ok {
		return
	}

	stats, err := h.auditService.GetStatistics(c.Request.Context(), req)
	if err != nil {
		RespondError(c, http.StatusInternalServerError, "statistics_failed", err.Error())
		return
	}

	RespondSuccess(c, stats)
}

func (h *AuditLogHandler) getLogByID(c *gin.Context) (*auditlog.AuditLog, bool) {
	logID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		RespondError(c, http.StatusBadRequest, "invalid_id", "Invalid log ID")
		return nil, false
	}

	log, err := h.auditService.GetByID(c.Request.Context(), logID)
	if err != nil {
		RespondError(c, http.StatusNotFound, "log_not_found", "Log not found")
		return nil, false
	}

	return log, true
}

func parseAuditLogListRequest(c *gin.Context) (*auditlog.ListAuditLogsRequest, bool) {
	q, ok := parseActivityListQuery(c)
	if !ok {
		return nil, false
	}
	req := &auditlog.ListAuditLogsRequest{
		ServerID: q.serverID, StartTime: q.start, EndTime: q.end, Page: q.page, PageSize: q.size,
		Action: auditlog.ActionType(c.Query("action")), Source: c.Query("source"), IP: c.Query("ip"),
		Keyword: firstNonEmptyQuery(c, "keyword", "q"), SortBy: c.Query("sort_by"), SortOrder: c.Query("sort_order"),
	}
	setQuerySelection(c, "type", &req.Type, &req.Types)
	setQuerySelection(c, "category", &req.Category, &req.Categories)
	setQuerySelection(c, "status", &req.Status, &req.Statuses)
	return req, true
}

func parseAuditLogStatisticsRequest(c *gin.Context) (*auditlog.AuditLogStatisticsRequest, bool) {
	days, start, end, ok := activityStatisticsWindow(c)
	if !ok {
		return nil, false
	}
	return &auditlog.AuditLogStatisticsRequest{
		Category: auditlog.LogCategory(c.Query("category")),
		Days:     days, StartTime: start, EndTime: end,
	}, true
}

func respondLogList(c *gin.Context, logs []*auditlog.AuditLogSummary, total int64, req *auditlog.ListAuditLogsRequest) {
	totalPages := int(total) / req.PageSize
	if int(total)%req.PageSize > 0 {
		totalPages++
	}

	RespondSuccess(c, protocol.AuditLogList{Logs: logs, Total: total, Page: req.Page, PageSize: req.PageSize, TotalPages: totalPages})
}
