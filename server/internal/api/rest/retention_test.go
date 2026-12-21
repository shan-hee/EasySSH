package rest

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/easyssh/server/internal/domain/retention"
	"github.com/gin-gonic/gin"
)

func TestRetentionRunReportsFailureWithoutStorageDetails(t *testing.T) {
	h := NewRetentionHandler(nil, &retention.Service{
		Policy:  func(context.Context) (retention.Policy, error) { return retention.Policy{}, nil },
		Content: func(context.Context) error { return errors.New("private-storage-path") },
	}, nil)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/", nil)
	h.Run(c)
	if rec.Code != http.StatusInternalServerError || strings.Contains(rec.Body.String(), "private-storage-path") ||
		!strings.Contains(rec.Body.String(), "retention_cleanup_failed") {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
}
