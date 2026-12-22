// Package localdata manages locally synced reference datasets (such as offline
// GeoIP databases, vector world boundaries, and derived server metadata) with
// pluggable dataset definitions, atomic file swaps, manual triggers, and
// periodic background updates.
package localdata

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	DatasetGeoIP           = "geoip"
	DatasetWorldAtlas      = "world_atlas"
	DatasetServerLocations = "server_locations"

	ScheduleDaily   = "daily"
	ScheduleWeekly  = "weekly"
	ScheduleMonthly = "monthly"

	StatusReady   = "ready"
	StatusMissing = "missing"
	StatusSyncing = "syncing"
	StatusError   = "error"

	stateFileName = "state.json"
	tickInterval  = time.Hour
	retryBackoff  = 6 * time.Hour
)

var (
	ErrUnknownDataset = errors.New("unknown local dataset")
	ErrAlreadySyncing = errors.New("dataset sync is already running")
	ErrInvalidConfig  = errors.New("invalid local dataset configuration")
)

// SyncRequest provides runtime context for a dataset sync implementation.
type SyncRequest struct {
	DataDir    string
	SourceURL  string
	HTTPClient *http.Client
}

// SyncOutcome describes the result of a successful dataset sync.
type SyncOutcome struct {
	Version      string
	SizeBytes    int64
	SHA256       string
	ItemsUpdated int
}

// LocalFileStats summarizes the on-disk state of a file-backed dataset.
type LocalFileStats struct {
	Exists    bool
	SizeBytes int64
	Version   string
}

// DatasetSpec registers one pluggable dataset with the localdata Service.
type DatasetSpec struct {
	ID                string
	DefaultAutoUpdate bool
	DefaultSchedule   string
	DefaultSourceURL  string
	SupportsCustomURL bool
	Filename          string
	Sync              func(context.Context, SyncRequest) (SyncOutcome, error)
	Inspect           func(dataDir string) LocalFileStats
}

// DatasetConfig holds user-configurable sync preferences for one dataset.
type DatasetConfig struct {
	AutoUpdate bool   `json:"auto_update"`
	Schedule   string `json:"schedule"`
	SourceURL  string `json:"source_url,omitempty"`
}

// DatasetConfigPatch updates user preferences for one dataset.
type DatasetConfigPatch struct {
	AutoUpdate *bool
	Schedule   *string
	SourceURL  *string
}

type persistedDataset struct {
	AutoUpdate    bool       `json:"auto_update"`
	Schedule      string     `json:"schedule"`
	SourceURL     string     `json:"source_url,omitempty"`
	Version       string     `json:"version,omitempty"`
	SizeBytes     int64      `json:"size_bytes,omitempty"`
	SHA256        string     `json:"sha256,omitempty"`
	ItemsUpdated  int        `json:"items_updated,omitempty"`
	LastSyncedAt  *time.Time `json:"last_synced_at,omitempty"`
	LastAttemptAt *time.Time `json:"last_attempt_at,omitempty"`
	LastError     string     `json:"last_error,omitempty"`
}

type persistedState struct {
	Datasets map[string]persistedDataset `json:"datasets"`
}

// DatasetView is the combined configuration and runtime status returned to API callers.
type DatasetView struct {
	ID                string
	Status            string
	AutoUpdate        bool
	Schedule          string
	SourceURL         string
	DefaultSourceURL  string
	SupportsCustomURL bool
	Version           string
	SizeBytes         int64
	SHA256            string
	ItemsUpdated      int
	LastSyncedAt      *time.Time
	LastAttemptAt     *time.Time
	NextSyncAt        *time.Time
	LastError         string
}

// Service coordinates configuration, persistence, manual triggers, and
// scheduled background syncing across all registered local datasets.
type Service struct {
	dir        string
	httpClient *http.Client
	now        func() time.Time

	mu      sync.Mutex
	order   []string
	specs   map[string]DatasetSpec
	state   map[string]persistedDataset
	running map[string]bool

	workerMu sync.Mutex
	cancel   context.CancelFunc
	done     sync.WaitGroup
}

// NewService creates a Service storing downloaded artifacts and manifest state
// under filepath.Join(baseDataDir, "local-data").
func NewService(baseDataDir string, specs ...DatasetSpec) (*Service, error) {
	dir := filepath.Join(baseDataDir, "local-data")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("create local-data directory: %w", err)
	}
	s := &Service{
		dir: dir,
		httpClient: &http.Client{
			Timeout: 3 * time.Minute,
		},
		now:     func() time.Time { return time.Now().UTC() },
		specs:   make(map[string]DatasetSpec, len(specs)),
		state:   make(map[string]persistedDataset, len(specs)),
		running: make(map[string]bool, len(specs)),
	}
	for _, spec := range specs {
		if spec.ID == "" || spec.Sync == nil {
			return nil, fmt.Errorf("invalid dataset spec %q", spec.ID)
		}
		if !validSchedule(spec.DefaultSchedule) {
			spec.DefaultSchedule = ScheduleWeekly
		}
		s.order = append(s.order, spec.ID)
		s.specs[spec.ID] = spec
		s.state[spec.ID] = persistedDataset{
			AutoUpdate: spec.DefaultAutoUpdate,
			Schedule:   spec.DefaultSchedule,
		}
	}
	if err := s.loadState(); err != nil {
		return nil, err
	}
	return s, nil
}

// DataDir returns the directory containing synced local dataset files.
func (s *Service) DataDir() string {
	return s.dir
}

// List returns the status and configuration of all registered datasets in registration order.
func (s *Service) List() []DatasetView {
	s.mu.Lock()
	defer s.mu.Unlock()
	views := make([]DatasetView, 0, len(s.order))
	for _, id := range s.order {
		views = append(views, s.buildViewLocked(id))
	}
	return views
}

// UpdateConfig validates and persists configuration changes for one dataset.
func (s *Service) UpdateConfig(id string, patch DatasetConfigPatch) (DatasetView, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	spec, ok := s.specs[id]
	if !ok {
		return DatasetView{}, ErrUnknownDataset
	}
	entry := s.state[id]
	if patch.AutoUpdate != nil {
		entry.AutoUpdate = *patch.AutoUpdate
	}
	if patch.Schedule != nil {
		sched := strings.TrimSpace(*patch.Schedule)
		if !validSchedule(sched) {
			return DatasetView{}, fmt.Errorf("%w: unsupported schedule %q", ErrInvalidConfig, sched)
		}
		entry.Schedule = sched
	}
	if patch.SourceURL != nil {
		raw := strings.TrimSpace(*patch.SourceURL)
		if raw != "" {
			if !spec.SupportsCustomURL {
				return DatasetView{}, fmt.Errorf("%w: dataset %q does not support custom source URLs", ErrInvalidConfig, id)
			}
			if err := validateSourceURL(raw); err != nil {
				return DatasetView{}, fmt.Errorf("%w: %v", ErrInvalidConfig, err)
			}
		}
		entry.SourceURL = raw
	}
	s.state[id] = entry
	if err := s.saveStateLocked(); err != nil {
		return DatasetView{}, err
	}
	return s.buildViewLocked(id), nil
}

// SyncOne runs an immediate sync for a single registered dataset.
func (s *Service) SyncOne(ctx context.Context, id string) (DatasetView, error) {
	s.mu.Lock()
	spec, ok := s.specs[id]
	if !ok {
		s.mu.Unlock()
		return DatasetView{}, ErrUnknownDataset
	}
	if s.running[id] {
		s.mu.Unlock()
		return DatasetView{}, ErrAlreadySyncing
	}
	s.running[id] = true
	entry := s.state[id]
	sourceURL := entry.SourceURL
	if sourceURL == "" {
		sourceURL = spec.DefaultSourceURL
	}
	s.mu.Unlock()

	startedAt := s.now()
	outcome, syncErr := spec.Sync(ctx, SyncRequest{
		DataDir:    s.dir,
		SourceURL:  sourceURL,
		HTTPClient: s.httpClient,
	})
	finishedAt := s.now()
	if finishedAt.Before(startedAt) {
		finishedAt = startedAt
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.running, id)
	current := s.state[id]
	current.LastAttemptAt = &finishedAt
	if syncErr != nil {
		current.LastError = truncateError(syncErr)
	} else {
		current.LastSyncedAt = &finishedAt
		current.LastError = ""
		current.Version = outcome.Version
		current.SizeBytes = outcome.SizeBytes
		current.SHA256 = outcome.SHA256
		current.ItemsUpdated = outcome.ItemsUpdated
	}
	s.state[id] = current
	if saveErr := s.saveStateLocked(); saveErr != nil {
		log.Printf("[LocalData] persist state after %s sync failed: %v", id, saveErr)
	}
	return s.buildViewLocked(id), syncErr
}

// SyncAll runs all registered datasets sequentially in registration order so
// dependent datasets (such as server_locations after geoip) benefit from fresh data.
func (s *Service) SyncAll(ctx context.Context) ([]DatasetView, error) {
	s.mu.Lock()
	ids := append([]string(nil), s.order...)
	s.mu.Unlock()

	var errs []error
	for _, id := range ids {
		if err := ctx.Err(); err != nil {
			errs = append(errs, err)
			break
		}
		if _, err := s.SyncOne(ctx, id); err != nil && !errors.Is(err, ErrAlreadySyncing) {
			errs = append(errs, fmt.Errorf("%s: %w", id, err))
		}
	}
	return s.List(), errors.Join(errs...)
}

// Start launches the periodic background scheduler checking for due datasets.
func (s *Service) Start(ctx context.Context) {
	s.workerMu.Lock()
	defer s.workerMu.Unlock()
	if s.cancel != nil {
		return
	}
	ctx, s.cancel = context.WithCancel(ctx)
	s.done.Add(1)
	go func() {
		defer s.done.Done()
		ticker := time.NewTicker(tickInterval)
		defer ticker.Stop()
		s.runDue(ctx)
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.runDue(ctx)
			}
		}
	}()
}

// Stop cancels the background scheduler and waits for any active tick to finish.
func (s *Service) Stop() {
	s.workerMu.Lock()
	cancel := s.cancel
	s.cancel = nil
	s.workerMu.Unlock()
	if cancel != nil {
		cancel()
	}
	s.done.Wait()
}

func (s *Service) runDue(ctx context.Context) {
	now := s.now()
	s.mu.Lock()
	due := make([]string, 0, len(s.order))
	for _, id := range s.order {
		if s.running[id] {
			continue
		}
		entry := s.state[id]
		if !entry.AutoUpdate {
			continue
		}
		if isDue(entry, now) {
			due = append(due, id)
		}
	}
	s.mu.Unlock()

	for _, id := range due {
		if ctx.Err() != nil {
			return
		}
		if _, err := s.SyncOne(ctx, id); err != nil && !errors.Is(err, context.Canceled) && !errors.Is(err, ErrAlreadySyncing) {
			log.Printf("[LocalData] scheduled sync %s failed: %v", id, err)
		}
	}
}

func (s *Service) buildViewLocked(id string) DatasetView {
	spec := s.specs[id]
	entry := s.state[id]
	sizeBytes := entry.SizeBytes
	version := entry.Version
	hasLocal := entry.LastSyncedAt != nil
	if spec.Inspect != nil {
		stats := spec.Inspect(s.dir)
		hasLocal = stats.Exists
		if stats.Exists {
			if stats.SizeBytes > 0 {
				sizeBytes = stats.SizeBytes
			}
			if version == "" && stats.Version != "" {
				version = stats.Version
			}
		} else {
			sizeBytes = 0
		}
	}
	status := StatusMissing
	switch {
	case s.running[id]:
		status = StatusSyncing
	case entry.LastError != "":
		status = StatusError
	case hasLocal:
		status = StatusReady
	}
	var nextSync *time.Time
	if entry.AutoUpdate {
		next := computeNextSync(entry, s.now())
		nextSync = &next
	}
	return DatasetView{
		ID:                id,
		Status:            status,
		AutoUpdate:        entry.AutoUpdate,
		Schedule:          entry.Schedule,
		SourceURL:         entry.SourceURL,
		DefaultSourceURL:  spec.DefaultSourceURL,
		SupportsCustomURL: spec.SupportsCustomURL,
		Version:           version,
		SizeBytes:         sizeBytes,
		SHA256:            entry.SHA256,
		ItemsUpdated:      entry.ItemsUpdated,
		LastSyncedAt:      cloneTimePtr(entry.LastSyncedAt),
		LastAttemptAt:     cloneTimePtr(entry.LastAttemptAt),
		NextSyncAt:        nextSync,
		LastError:         entry.LastError,
	}
}

func (s *Service) loadState() error {
	path := filepath.Join(s.dir, stateFileName)
	raw, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return fmt.Errorf("read local-data state: %w", err)
	}
	var disk persistedState
	if err := json.Unmarshal(raw, &disk); err != nil {
		// Corrupted manifest should not prevent the server from starting.
		log.Printf("[LocalData] ignoring unreadable state file %s: %v", path, err)
		return nil
	}
	for id, saved := range disk.Datasets {
		spec, ok := s.specs[id]
		if !ok {
			continue
		}
		if !validSchedule(saved.Schedule) {
			saved.Schedule = spec.DefaultSchedule
		}
		if !spec.SupportsCustomURL {
			saved.SourceURL = ""
		}
		s.state[id] = saved
	}
	return nil
}

func (s *Service) saveStateLocked() error {
	payload, err := json.MarshalIndent(persistedState{Datasets: s.state}, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal local-data state: %w", err)
	}
	return writeFileAtomic(filepath.Join(s.dir, stateFileName), payload)
}

func validSchedule(v string) bool {
	switch v {
	case ScheduleDaily, ScheduleWeekly, ScheduleMonthly:
		return true
	default:
		return false
	}
}

func scheduleDuration(v string) time.Duration {
	switch v {
	case ScheduleDaily:
		return 24 * time.Hour
	case ScheduleMonthly:
		return 30 * 24 * time.Hour
	default:
		return 7 * 24 * time.Hour
	}
}

func isDue(entry persistedDataset, now time.Time) bool {
	if entry.LastError != "" && entry.LastAttemptAt != nil && now.Sub(*entry.LastAttemptAt) < retryBackoff {
		return false
	}
	if entry.LastSyncedAt == nil {
		return true
	}
	return now.Sub(*entry.LastSyncedAt) >= scheduleDuration(entry.Schedule)
}

func computeNextSync(entry persistedDataset, now time.Time) time.Time {
	if entry.LastError != "" && entry.LastAttemptAt != nil {
		t := entry.LastAttemptAt.Add(retryBackoff)
		if t.After(now) {
			return t
		}
		return now
	}
	if entry.LastSyncedAt == nil {
		return now
	}
	t := entry.LastSyncedAt.Add(scheduleDuration(entry.Schedule))
	if t.Before(now) {
		return now
	}
	return t
}

func validateSourceURL(raw string) error {
	parsed, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("invalid URL")
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return fmt.Errorf("URL must use http or https")
	}
	if parsed.Hostname() == "" {
		return fmt.Errorf("URL must include a hostname")
	}
	return nil
}

func cloneTimePtr(t *time.Time) *time.Time {
	if t == nil {
		return nil
	}
	copyVal := t.UTC()
	return &copyVal
}

func truncateError(err error) string {
	msg := strings.TrimSpace(err.Error())
	if len(msg) > 512 {
		return msg[:509] + "..."
	}
	return msg
}

func writeFileAtomic(dest string, data []byte) error {
	dir := filepath.Dir(dest)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, filepath.Base(dest)+".*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, dest); err != nil {
		return err
	}
	cleanup = false
	return nil
}

func hashFile(path string) (int64, string, error) {
	f, err := os.Open(path)
	if err != nil {
		return 0, "", err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return 0, "", err
	}
	return n, hex.EncodeToString(h.Sum(nil)), nil
}
