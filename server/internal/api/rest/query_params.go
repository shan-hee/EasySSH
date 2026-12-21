package rest

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

// Omitted values use the documented default; malformed destructive/query inputs never silently fall back.
func parseBoundedQueryInt(c *gin.Context, key string, fallback, minimum, maximum int) (int, bool) {
	raw, present := c.GetQuery(key)
	if !present {
		// GetQuery treats an explicitly empty value as missing; preserve that distinction.
		if _, present = c.Request.URL.Query()[key]; !present {
			return fallback, true
		}
	}
	value, err := strconv.Atoi(raw)
	if err != nil || value < minimum || value > maximum {
		RespondError(c, http.StatusBadRequest, "invalid_"+key, fmt.Sprintf("%s must be between %d and %d", key, minimum, maximum))
		return 0, false
	}
	return value, true
}

func activityDates(c *gin.Context) (start, end *time.Time, ok bool) {
	start, ok = parseQueryTime(c, "start_date", false)
	if !ok {
		return nil, nil, false
	}
	end, ok = parseQueryTime(c, "end_date", true)
	if !ok {
		return nil, nil, false
	}
	if start != nil && end != nil && start.After(*end) {
		RespondError(c, http.StatusBadRequest, "invalid_date_range", "start_date must not be after end_date")
		return nil, nil, false
	}
	return start, end, true
}

type activityListQuery struct {
	serverID   *uuid.UUID
	start, end *time.Time
	page, size int
}

func parseActivityListQuery(c *gin.Context) (activityListQuery, bool) {
	var q activityListQuery
	if raw := c.Query("server_id"); raw != "" {
		id, err := uuid.Parse(raw)
		if err != nil {
			RespondError(c, http.StatusBadRequest, "invalid_server_id", "Invalid server_id")
			return q, false
		}
		q.serverID = &id
	}
	var ok bool
	q.start, q.end, ok = activityDates(c)
	if !ok {
		return q, false
	}
	q.page, ok = parseBoundedQueryInt(c, "page", 1, 1, 1_000_000)
	if !ok {
		return q, false
	}
	q.size, ok = parseBoundedQueryInt(c, "page_size", 20, 1, 500)
	return q, ok
}

func activityStatisticsWindow(c *gin.Context) (days int, start, end *time.Time, ok bool) {
	days, ok = parseBoundedQueryInt(c, "days", 30, 1, 365)
	if !ok {
		return 0, nil, nil, false
	}
	start, end, ok = activityDates(c)
	return days, start, end, ok
}

func parseQueryTime(c *gin.Context, key string, endOfDay bool) (*time.Time, bool) {
	value := c.Query(key)
	if value == "" {
		return nil, true
	}

	if parsed, err := time.Parse(time.RFC3339, value); err == nil {
		return &parsed, true
	}

	parsed, err := time.Parse("2006-01-02", value)
	if err != nil {
		RespondError(c, http.StatusBadRequest, "invalid_"+key, "Invalid "+key)
		return nil, false
	}
	if endOfDay {
		parsed = parsed.AddDate(0, 0, 1).Add(-time.Nanosecond)
	}
	return &parsed, true
}

func firstNonEmptyQuery(c *gin.Context, keys ...string) string {
	for _, key := range keys {
		if value := c.Query(key); value != "" {
			return value
		}
	}
	return ""
}

// Accept repeated parameters and comma-separated values, preserving first-seen order.
func queryValues[T ~string](c *gin.Context, key string) []T {
	rawValues := c.QueryArray(key)
	values := make([]T, 0, len(rawValues))
	seen := make(map[string]struct{})
	for _, rawValue := range rawValues {
		for _, part := range strings.Split(rawValue, ",") {
			value := strings.TrimSpace(part)
			if value == "" {
				continue
			}
			if _, exists := seen[value]; exists {
				continue
			}
			seen[value] = struct{}{}
			values = append(values, T(value))
		}
	}
	return values
}

func setQuerySelection[T ~string](c *gin.Context, key string, single *T, multiple *[]T) {
	values := queryValues[T](c, key)
	switch len(values) {
	case 0:
		return
	case 1:
		*single = values[0]
	default:
		*multiple = values
	}
}
