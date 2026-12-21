package transferjob

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/domain/systemconfig"
	"github.com/easyssh/shared/protocol"
	"github.com/google/uuid"
)

func (s *service) GetArtifact(ctx context.Context, id uuid.UUID) (*TransferJob, string, error) {
	job, err := s.GetJob(ctx, id)
	if err != nil {
		return nil, "", err
	}
	if job.ArtifactPath == "" || job.Status != JobStatusCompleted {
		return nil, "", ErrArtifactNotReady
	}
	if job.ArtifactExpiresAt != nil && time.Now().After(*job.ArtifactExpiresAt) {
		return nil, "", ErrArtifactNotReady
	}
	if _, err := os.Stat(job.ArtifactPath); err != nil {
		return nil, "", ErrArtifactNotReady
	}
	return job, job.ArtifactPath, nil
}

func (s *service) ArtifactRequirements(ctx context.Context, scope access.Scope, ref string) ([]access.Requirement, error) {
	id, err := uuid.Parse(ref)
	if err != nil {
		return nil, ErrInvalidJobRequest
	}
	job, _, err := s.GetArtifact(access.WithScope(ctx, scope), id)
	if err != nil {
		return nil, err
	}
	serverID := job.SourceServerID
	if serverID == nil {
		serverID = job.TargetServerID
	}
	if serverID == nil {
		return nil, ErrInvalidJobRequest
	}
	req := access.Requirement{Action: protocol.FilesDownload, ServerID: serverID.String()}
	if err := scope.Check(ctx, req); err != nil {
		return nil, err
	}
	return []access.Requirement{req}, nil
}

func (s *service) config(ctx context.Context) (*systemconfig.SystemConfig, error) {
	var cfg *systemconfig.SystemConfig
	if s.systemConfig == nil {
		cfg = &systemconfig.SystemConfig{MaxFileUploadSize: 100}
	} else {
		current, err := s.systemConfig.Get(ctx)
		if err != nil {
			return nil, err
		}
		if current == nil {
			return nil, errors.New("missing transfer configuration")
		}
		cfg = current
	}
	cfg.ApplyTransferDefaults()
	return cfg, nil
}

func (s *service) storageRoot(cfg *systemconfig.SystemConfig) string {
	configured := strings.TrimSpace(cfg.TransferStoragePath)
	if configured != "" {
		if abs, err := filepath.Abs(configured); err == nil {
			return abs
		}
		return configured
	}
	base := strings.TrimSpace(s.dataDir)
	if base == "" {
		base = "./data"
	}
	return filepath.Join(base, "transfers")
}

func (s *service) artifactPath(cfg *systemconfig.SystemConfig, job *TransferJob, group string, fileName string) (string, error) {
	root := s.storageRoot(cfg)
	dir := filepath.Join(root, job.ID.String(), group)
	if err := os.MkdirAll(dir, 0750); err != nil {
		return "", err
	}
	return filepath.Join(dir, fileName), nil
}

// Callers hold the storage and artifact locks. Never use a stored path as
// a deletion root: a restored record may still point at a previous instance.
func (s *service) removeJobFiles(ctx context.Context, cfg *systemconfig.SystemConfig, job *TransferJob) error {
	if job == nil || !job.ArtifactManaged {
		return nil
	}
	if job.ID == uuid.Nil {
		return ErrInvalidJobRequest
	}
	dir := filepath.Join(s.storageRoot(cfg), job.ID.String())
	if strings.TrimSpace(job.ArtifactPath) != "" {
		relative, err := filepath.Rel(dir, job.ArtifactPath)
		if err != nil || !filepath.IsLocal(relative) || relative == "." {
			return fmt.Errorf("%w: artifact is outside the managed job directory", ErrInvalidJobRequest)
		}
		active, err := s.repo.HasActiveArtifactReference(ctx, job.ArtifactPath, job.ID)
		if err != nil {
			return err
		}
		if active {
			return ErrArtifactInUse
		}
	}
	return os.RemoveAll(dir)
}

func (s *service) cleanupExpired(ctx context.Context) {
	s.storageMu.RLock()
	defer s.storageMu.RUnlock()
	cfg, err := s.config(ctx)
	if err != nil {
		log.Printf("[TransferJob] read cleanup settings: %v", err)
		return
	}
	before := time.Now().UTC()
	jobs, err := s.repo.FindExpired(ctx, before, 100, cfg.TransferCleanupEnabled)
	if err != nil {
		log.Printf("[TransferJob] find expired jobs: %v", err)
		return
	}
	for _, candidate := range jobs {
		if ctx.Err() != nil {
			return
		}
		if err := s.expireArtifact(ctx, cfg, candidate.ID, before); err != nil && !errors.Is(err, ErrArtifactInUse) {
			log.Printf("[TransferJob] expire artifact: job=%s error=%v", candidate.ID, err)
		}
	}
}

func (s *service) expireArtifact(ctx context.Context, cfg *systemconfig.SystemConfig, id uuid.UUID, before time.Time) error {
	s.artifactMu.Lock()
	defer s.artifactMu.Unlock()
	// Binding or cancellation may have changed the candidate since the scan.
	job, err := s.repo.GetByID(ctx, id)
	if err != nil {
		return err
	}
	if job.ArtifactCleanedAt != nil || job.ArtifactExpiresAt == nil || !job.ArtifactExpiresAt.Before(before) ||
		!slices.Contains(expirableStatuses(), job.Status) || isScheduledStagedInput(job) {
		return nil
	}
	now := time.Now().UTC()
	updates := map[string]any{}
	if job.Status == JobStatusCreated {
		updates["status"] = JobStatusCancelled
		updates["finished_at"] = &now
		updates["error_message"] = "staged artifact expired before execution"
	}
	// Expiry prevents new work even when physical cleanup is disabled. Keep
	// managed files discoverable for the next run after cleanup is re-enabled.
	if !job.ArtifactManaged || cfg.TransferCleanupEnabled {
		if err := s.removeJobFiles(ctx, cfg, job); err != nil {
			return err
		}
		updates["artifact_cleaned_at"] = &now
		if job.ArtifactManaged {
			updates["artifact_size"] = 0
			updates["artifact_path"] = ""
		}
	}
	if len(updates) == 0 {
		return nil
	}
	_, err = s.repo.UpdateIfStatus(ctx, job.ID, []JobStatus{job.Status}, updates)
	return err
}

func retentionDays(requested int, cfg *systemconfig.SystemConfig) int {
	if requested > 0 {
		return requested
	}
	if cfg.TransferRetentionDays > 0 {
		return cfg.TransferRetentionDays
	}
	return systemconfig.DefaultTransferRetentionDays()
}

func (s *service) defaultExpiration(ctx context.Context) *time.Time {
	cfg, err := s.config(ctx)
	days := systemconfig.DefaultTransferRetentionDays()
	if err == nil && cfg != nil {
		days = retentionDays(0, cfg)
	}
	expiresAt := time.Now().AddDate(0, 0, days)
	return &expiresAt
}

// A native database snapshot is consistent by itself. Hold local artifacts stable
// for the entire database + files snapshot so cleanup cannot delete referenced files.
func (s *service) SnapshotStorage(fn func() error) error {
	_, done, err := s.beginOperation(context.Background())
	if err != nil {
		return err
	}
	defer done()
	if !s.storageMu.TryLock() {
		return errors.New("file transfers or cleanup are active; retry backup when they finish")
	}
	defer s.storageMu.Unlock()
	return fn()
}
