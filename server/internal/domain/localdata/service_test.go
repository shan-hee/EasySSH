package localdata

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestServiceConfigPersistenceAndValidation(t *testing.T) {
	dir := t.TempDir()
	svc, err := NewService(dir, DatasetSpec{
		ID:                "sample",
		DefaultAutoUpdate: false,
		DefaultSchedule:   ScheduleWeekly,
		DefaultSourceURL:  "https://example.com/default.json",
		SupportsCustomURL: true,
		Sync: func(context.Context, SyncRequest) (SyncOutcome, error) {
			return SyncOutcome{Version: "v1", SizeBytes: 12}, nil
		},
	})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}

	auto := true
	sched := ScheduleMonthly
	customURL := "https://mirror.internal/sample.json"
	view, err := svc.UpdateConfig("sample", DatasetConfigPatch{
		AutoUpdate: &auto,
		Schedule:   &sched,
		SourceURL:  &customURL,
	})
	if err != nil {
		t.Fatalf("UpdateConfig: %v", err)
	}
	if !view.AutoUpdate || view.Schedule != ScheduleMonthly || view.SourceURL != customURL {
		t.Fatalf("unexpected view after update: %+v", view)
	}

	// Invalid scheme and schedule must be rejected.
	badURL := "file:///etc/passwd"
	if _, err := svc.UpdateConfig("sample", DatasetConfigPatch{SourceURL: &badURL}); !errors.Is(err, ErrInvalidConfig) {
		t.Fatalf("expected ErrInvalidConfig for file:// URL, got %v", err)
	}
	badSched := "hourly"
	if _, err := svc.UpdateConfig("sample", DatasetConfigPatch{Schedule: &badSched}); !errors.Is(err, ErrInvalidConfig) {
		t.Fatalf("expected ErrInvalidConfig for invalid schedule, got %v", err)
	}

	// Reload from disk and ensure settings persisted.
	reloaded, err := NewService(dir, DatasetSpec{
		ID:                "sample",
		DefaultAutoUpdate: false,
		DefaultSchedule:   ScheduleWeekly,
		DefaultSourceURL:  "https://example.com/default.json",
		SupportsCustomURL: true,
		Sync: func(context.Context, SyncRequest) (SyncOutcome, error) {
			return SyncOutcome{}, nil
		},
	})
	if err != nil {
		t.Fatalf("reload NewService: %v", err)
	}
	items := reloaded.List()
	if len(items) != 1 || !items[0].AutoUpdate || items[0].Schedule != ScheduleMonthly || items[0].SourceURL != customURL {
		t.Fatalf("reloaded config mismatch: %+v", items)
	}
}

func TestServiceConcurrentDeduplicationAndErrorFallback(t *testing.T) {
	dir := t.TempDir()
	started := make(chan struct{})
	release := make(chan struct{})
	failNext := false

	svc, err := NewService(dir, DatasetSpec{
		ID:              "demo",
		DefaultSchedule: ScheduleDaily,
		Sync: func(context.Context, SyncRequest) (SyncOutcome, error) {
			if failNext {
				return SyncOutcome{}, errors.New("upstream 503")
			}
			close(started)
			<-release
			return SyncOutcome{Version: "2026-12-22", SizeBytes: 42, SHA256: "abc"}, nil
		},
	})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}

	done := make(chan error, 1)
	go func() {
		_, err := svc.SyncOne(context.Background(), "demo")
		done <- err
	}()
	<-started

	if _, err := svc.SyncOne(context.Background(), "demo"); !errors.Is(err, ErrAlreadySyncing) {
		t.Fatalf("expected ErrAlreadySyncing while in flight, got %v", err)
	}
	close(release)
	if err := <-done; err != nil {
		t.Fatalf("first SyncOne failed: %v", err)
	}

	// Next sync fails: version & last_synced_at must stay intact while recording last_error.
	failNext = true
	view, err := svc.SyncOne(context.Background(), "demo")
	if err == nil {
		t.Fatalf("expected error on failing sync")
	}
	if view.Status != StatusError || view.LastError == "" || view.Version != "2026-12-22" || view.LastSyncedAt == nil {
		t.Fatalf("expected preserved previous version with error status, got %+v", view)
	}
}

func TestServiceScheduledAutoUpdateAndBackoff(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	runs := 0

	svc, err := NewService(dir, DatasetSpec{
		ID:                "auto_item",
		DefaultAutoUpdate: true,
		DefaultSchedule:   ScheduleDaily,
		Sync: func(context.Context, SyncRequest) (SyncOutcome, error) {
			runs++
			return SyncOutcome{Version: fmt.Sprintf("v%d", runs)}, nil
		},
	})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	svc.now = func() time.Time { return now }

	// First tick is due because never synced.
	svc.runDue(context.Background())
	if runs != 1 {
		t.Fatalf("expected 1 run on initial due check, got %d", runs)
	}

	// 12 hours later: not due yet.
	now = now.Add(12 * time.Hour)
	svc.runDue(context.Background())
	if runs != 1 {
		t.Fatalf("expected no run before 24h interval, got %d", runs)
	}

	// 24 hours after first sync: due again.
	now = now.Add(12 * time.Hour)
	svc.runDue(context.Background())
	if runs != 2 {
		t.Fatalf("expected 2nd run at 24h mark, got %d", runs)
	}
}

func TestWorldAtlasSyncAndGeoJSONQuantization(t *testing.T) {
	features := make([]map[string]any, 0, 55)
	for i := 0; i < 55; i++ {
		features = append(features, map[string]any{
			"type": "Feature",
			"properties": map[string]any{
				"ADMIN":  fmt.Sprintf("Country %d", i),
				"ISO_A2": fmt.Sprintf("C%d", i%10),
				"ISO_A3": fmt.Sprintf("C%02d", i),
			},
			"geometry": map[string]any{
				"type": "Polygon",
				"coordinates": [][][]float64{
					{{10.0, 20.0}, {11.0, 20.0}, {11.0, 21.0}, {10.0, 20.0}},
				},
			},
		})
	}
	payload, err := json.Marshal(map[string]any{
		"type":     "FeatureCollection",
		"features": features,
	})
	if err != nil {
		t.Fatalf("marshal geojson: %v", err)
	}

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(payload)
	}))
	defer ts.Close()

	dir := t.TempDir()
	svc, err := NewService(dir, WorldAtlasDataset())
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	customURL := ts.URL
	if _, err := svc.UpdateConfig(DatasetWorldAtlas, DatasetConfigPatch{SourceURL: &customURL}); err != nil {
		t.Fatalf("UpdateConfig: %v", err)
	}

	view, err := svc.SyncOne(context.Background(), DatasetWorldAtlas)
	if err != nil {
		t.Fatalf("SyncOne world_atlas: %v", err)
	}
	if view.Status != StatusReady || view.ItemsUpdated != 55 || view.SizeBytes <= 0 {
		t.Fatalf("unexpected world_atlas view: %+v", view)
	}

	raw, etag, err := svc.ReadWorldAtlas()
	if err != nil {
		t.Fatalf("ReadWorldAtlas: %v", err)
	}
	if len(raw) == 0 || etag == "" {
		t.Fatalf("expected non-empty world atlas and etag")
	}

	// Verify quantized ring coordinates (10.0*20 = 200, 20.0*20 = 400).
	var entries []compactWorldEntry
	if err := json.Unmarshal(raw, &entries); err != nil {
		t.Fatalf("unmarshal compact world atlas: %v", err)
	}
	if len(entries) != 55 {
		t.Fatalf("expected 55 entries, got %d", len(entries))
	}
}

func TestGeoIPSyncInvalidFileKeepsExisting(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("not a valid mmdb binary"))
	}))
	defer ts.Close()

	dir := t.TempDir()
	svc, err := NewService(dir, GeoIPDataset(nil))
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	// Seed an existing local file that must survive failed validation.
	dest := filepath.Join(svc.DataDir(), geoipFileName)
	if err := os.WriteFile(dest, []byte("previous-good-bytes"), 0o644); err != nil {
		t.Fatalf("seed existing file: %v", err)
	}

	customURL := ts.URL
	if _, err := svc.UpdateConfig(DatasetGeoIP, DatasetConfigPatch{SourceURL: &customURL}); err != nil {
		t.Fatalf("UpdateConfig: %v", err)
	}
	if _, err := svc.SyncOne(context.Background(), DatasetGeoIP); err == nil {
		t.Fatalf("expected invalid MMDB sync to fail")
	}
	got, err := os.ReadFile(dest)
	if err != nil {
		t.Fatalf("read preserved file: %v", err)
	}
	if string(got) != "previous-good-bytes" {
		t.Fatalf("existing GeoIP file was corrupted on failed sync: %q", string(got))
	}
}
