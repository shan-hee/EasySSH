package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/easyssh/server/internal/platform"
	"github.com/easyssh/shared/secretcrypto"
	"github.com/gin-gonic/gin"
)

func TestApplicationComposesWithIsolatedSQLite(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cfg, database, _ := migrationFixture(t)
	cfg.Server.Env = "production"
	cfg.Server.WebDevPort = 3000
	if err := startDatabase(cfg, database, nil, migrationOptions{}); err != nil {
		t.Fatal(err)
	}
	cipher, err := crypto.NewEncryptor(cfg.Server.EncryptionKey)
	if err != nil {
		t.Fatal(err)
	}
	app := &application{host: host{config: cfg, db: database, cipher: cipher, info: platform.NewRuntimeInfo(platform.RuntimeOptions{
		DataDir: maintenanceDataDir(cfg), Version: "1.2.3",
	})}}
	defer app.close()
	if err := app.compose(t.Context()); err != nil {
		t.Fatal(err)
	}
	router, err := app.router()
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		path string
		code int
	}{
		{"/api/v1/health", http.StatusOK},
		{"/api/v1/ping", http.StatusOK},
		{"/api/v1/servers", http.StatusUnauthorized},
		{"/api/v1/owner/profile", http.StatusUnauthorized},
	} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, tc.path, nil)
		router.ServeHTTP(rec, req)
		if rec.Code != tc.code {
			t.Errorf("%s: status %d, want %d", tc.path, rec.Code, tc.code)
		}
		if tc.path == "/api/v1/health" {
			var status struct {
				Version      string
				Dependencies map[string]string
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &status); err != nil || status.Dependencies["database"] != "ok" || status.Version != "1.2.3" {
				t.Fatalf("health: %+v; %v", status, err)
			}
		}
	}
	select {
	case <-app.tasks.startGate:
		t.Fatal("composition must not start the queue")
	default:
	}
}
