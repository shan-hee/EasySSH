package routes

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/server/internal/api/rest"
	"github.com/easyssh/server/internal/platform"
	"github.com/gin-gonic/gin"
)

// Exercise the real registrar, not individual handler methods. Each stub
// aborts before its protected endpoint and records which guard ran.
func TestRouteGroupsAndPublicProbes(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	v1 := middleware.NewPolicyRoutes(r.Group("/api/v1"))
	deny := func(name string) gin.HandlerFunc {
		return func(c *gin.Context) {
			c.Header("X-Guard", name)
			c.AbortWithStatus(http.StatusUnauthorized)
		}
	}
	guards := Guards{
		Owner: deny("owner"), Visitor: deny("visitor"), Execution: deny("execution"),
		Audit: deny("audit"), LoginLimit: deny("login"), TwoFALimit: deny("2fa"), APILimit: deny("api"),
	}
	var dependencyError error
	h := Handlers{Runtime: rest.NewRuntimeHandler(platform.RuntimeInfo{Version: "test"}, func(ctx context.Context) error {
		if deadline, ok := ctx.Deadline(); !ok || time.Until(deadline) > 500*time.Millisecond {
			t.Error("database check was not bounded")
		}
		return dependencyError
	})}
	h.Register(v1, guards)
	if err := v1.Audit(r.Routes()); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ method, path, guard string }{
		{"GET", "/owner/profile", "owner"},
		{"POST", "/owner/login", "login"},
		{"GET", "/access/context", "visitor"},
		{"POST", "/access/tickets", "execution"},
		{"GET", "/mcp", "visitor"},
		{"POST", "/automation/tools/example", "execution"},
		{"GET", "/servers", "execution"},
		{"GET", "/sftp/example/list", "execution"},
		{"PUT", "/dashboard/deployment", "owner"},
		{"PUT", "/dashboard/favorites/example", "owner"},
		{"GET", "/logs", "owner"},
		{"GET", "/tasks", "execution"},
		{"GET", "/settings/system", "owner"},
		{"GET", "/sync/status", "owner"},
		{"GET", "/backup/instances", "owner"},
	} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(tc.method, "/api/v1"+tc.path, nil))
		if w.Code != http.StatusUnauthorized || w.Header().Get("X-Guard") != tc.guard {
			t.Errorf("%s %s: status=%d guard=%q", tc.method, tc.path, w.Code, w.Header().Get("X-Guard"))
		}
	}
	for _, method := range []string{"GET", "HEAD"} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(method, "/api/v1/ping", nil))
		if w.Code != http.StatusOK || (method == "HEAD") != (w.Body.Len() == 0) {
			t.Errorf("ping %s: %d %q", method, w.Code, w.Body.String())
		}
	}
	for _, want := range []string{"ok", "error: unavailable"} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/health", nil))
		var body struct {
			Status, Service, Version string
			Dependencies             map[string]string
		}
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if w.Code != http.StatusOK || body.Status != "ok" || body.Version != "test" || body.Service != "easyssh-api" || body.Dependencies["database"] != want {
			t.Errorf("health: %d %+v", w.Code, body)
		}
		dependencyError = errors.New("unavailable")
	}
	r.GET("/api/v1/undeclared", func(*gin.Context) {})
	if err := v1.Audit(r.Routes()); err == nil {
		t.Fatal("accepted a route without an access policy")
	}
}
