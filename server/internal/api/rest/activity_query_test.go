package rest

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestActivityQueriesRejectInvalidBoundsAndReversedDates(t *testing.T) {
	parsers := map[string]func(*gin.Context) bool{
		"operation-list": func(c *gin.Context) bool { _, ok := parseOperationRecordListRequest(c); return ok },
		"audit-list":     func(c *gin.Context) bool { _, ok := parseAuditLogListRequest(c); return ok },
		"operation-statistics": func(c *gin.Context) bool {
			_, ok := parseOperationRecordStatisticsRequest(c)
			return ok
		},
		"audit-statistics": func(c *gin.Context) bool { _, ok := parseAuditLogStatisticsRequest(c); return ok },
	}
	for name, parse := range parsers {
		t.Run(name, func(t *testing.T) {
			queries := []string{"start_date=2026-10-31&end_date=2026-10-30"}
			if name == "operation-list" || name == "audit-list" {
				queries = append(queries, "page=bad", "page=0", "page=1000001", "page_size=501", "page_size=")
			} else {
				queries = append(queries, "days=bad", "days=0", "days=366", "days=")
			}
			for _, query := range queries {
				recorder := httptest.NewRecorder()
				ctx, _ := gin.CreateTestContext(recorder)
				ctx.Request = httptest.NewRequest(http.MethodGet, "/?"+query, nil)
				if parse(ctx) || recorder.Code != http.StatusBadRequest {
					t.Fatalf("invalid query accepted: %s", query)
				}
			}
		})
	}
}

func TestActivityQueriesAcceptMaxPageSize500(t *testing.T) {
	t.Run("operation-list", func(t *testing.T) {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodGet, "/?page=1&page_size=500", nil)
		req, ok := parseOperationRecordListRequest(ctx)
		if !ok || req.PageSize != 500 {
			t.Fatalf("expected page_size=500 accepted, got ok=%v req=%+v", ok, req)
		}
	})
	t.Run("audit-list", func(t *testing.T) {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodGet, "/?page=1&page_size=500", nil)
		req, ok := parseAuditLogListRequest(ctx)
		if !ok || req.PageSize != 500 {
			t.Fatalf("expected page_size=500 accepted, got ok=%v req=%+v", ok, req)
		}
	})
}

func TestActivityQueriesShareFiltersAndInclusiveDates(t *testing.T) {
	const url = "/?type=connection&type=connection,transfer&category=activity&status=success,failure&status=failure&q=backup&start_date=2026-05-01&end_date=2026-05-01"
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, url, nil)
	audit, ok := parseAuditLogListRequest(c)
	if !ok {
		t.Fatal("audit query rejected")
	}
	ops, ok := parseOperationRecordListRequest(c)
	if !ok {
		t.Fatal("activity query rejected")
	}
	if audit.Keyword != "backup" || ops.Keyword != audit.Keyword || len(ops.Types) != 2 || len(audit.Types) != 2 ||
		audit.Types[0] != "connection" || ops.Types[1] != "transfer" || len(ops.Statuses) != 2 || len(audit.Statuses) != 2 ||
		audit.Category != "activity" || ops.Category != "activity" || audit.Page != 1 || ops.PageSize != 20 {
		t.Fatalf("different filters: %+v %+v", audit, ops)
	}
	if audit.StartTime == nil || audit.EndTime == nil || ops.StartTime == nil || ops.EndTime == nil ||
		!audit.StartTime.Equal(*ops.StartTime) || !audit.EndTime.Equal(*ops.EndTime) ||
		!audit.EndTime.Add(1).Equal(audit.StartTime.AddDate(0, 0, 1)) {
		t.Fatal("date-only filters must cover the entire day")
	}
}
