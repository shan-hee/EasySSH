package transferjob

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/domain/systemconfig"
	"github.com/easyssh/shared/protocol"
	"github.com/google/uuid"
)

func (s *service) config(ctx context.Context) (*systemconfig.SystemConfig, error) {
	if s.systemConfig == nil {
		return &systemconfig.SystemConfig{
			TransferRetentionDays:  systemconfig.DefaultTransferRetentionDays(),
			TransferMaxStorageGB:   systemconfig.DefaultTransferMaxStorageGB(),
			TransferMaxConcurrency: systemconfig.DefaultTransferMaxConcurrency(),
			TransferMaxEntries:     systemconfig.DefaultTransferMaxEntries(),
			TransferMaxDepth:       systemconfig.DefaultTransferMaxDepth(),
			MaxFileUploadSize:      100,
		}, nil
	}
	cfg, err := s.systemConfig.Get(ctx)
	if err != nil {
		return nil, err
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

func (s *service) artifactPath(ctx context.Context, cfg *systemconfig.SystemConfig, job *TransferJob, group string, fileName string) (string, error) {
	root := s.storageRoot(cfg)
	dir := filepath.Join(root, job.ID.String(), group)
	if err := os.MkdirAll(dir, 0750); err != nil {
		return "", err
	}
	return filepath.Join(dir, fileName), nil
}

func (s *service) jobDir(cfg *systemconfig.SystemConfig, job *TransferJob) string {
	if job != nil && strings.TrimSpace(job.ArtifactPath) != "" {
		candidate := filepath.Dir(filepath.Dir(filepath.Clean(job.ArtifactPath)))
		if filepath.Base(candidate) == job.ID.String() {
			return candidate
		}
	}
	return filepath.Join(s.storageRoot(cfg), job.ID.String())
}

func (s *service) removeJobFiles(ctx context.Context, job *TransferJob) error {
	cfg, err := s.config(ctx)
	if err != nil {
		return err
	}
	if job == nil {
		return nil
	}
	if !job.ArtifactManaged {
		return nil
	}
	dir := s.jobDir(cfg, job)
	if strings.TrimSpace(dir) == "" || dir == "." || dir == string(filepath.Separator) {
		return nil
	}
	return os.RemoveAll(dir)
}

func (s *service) cleanupExpired(ctx context.Context) {
	s.storageMu.RLock()
	defer s.storageMu.RUnlock()
	cfg, err := s.config(ctx)
	if err != nil || cfg == nil {
		return
	}
	jobs, err := s.repo.FindExpired(ctx, time.Now(), 100)
	if err != nil {
		fmt.Printf("[TransferJob] find expired jobs failed: %v\n", err)
		return
	}
	s.artifactMu.Lock()
	defer s.artifactMu.Unlock()
	for _, job := range jobs {
		if ctx.Err() != nil {
			return
		}
		current, err := s.repo.GetByID(ctx, job.ID)
		if err != nil {
			log.Printf("[TransferJob] reload cleanup candidate: %v", err)
			continue
		}
		if current.ArtifactCleanedAt != nil || current.ArtifactExpiresAt == nil || !current.ArtifactExpiresAt.Before(time.Now()) {
			continue
		}
		if current.Status != JobStatusCreated && current.Status != JobStatusCompleted && current.Status != JobStatusFailed && current.Status != JobStatusCancelled && current.Status != JobStatusUnknown {
			continue
		}
		job = current
		if cfg.TransferCleanupEnabled && job.ArtifactManaged {
			if strings.TrimSpace(job.ArtifactPath) != "" {
				inUse, err := s.repo.HasActiveArtifactReference(ctx, job.ArtifactPath, job.ID)
				if err != nil {
					fmt.Printf("[TransferJob] check artifact references failed: %v\n", err)
					continue
				}
				if inUse {
					continue
				}
			}
			if err := os.RemoveAll(s.jobDir(cfg, job)); err != nil {
				log.Printf("[TransferJob] remove expired artifact: %v", err)
				continue
			}
		}
		now := time.Now().UTC()
		updates := map[string]interface{}{"artifact_cleaned_at": &now}
		if cfg.TransferCleanupEnabled && job.ArtifactManaged {
			updates["artifact_size"] = 0
			updates["artifact_path"] = ""
		}
		if job.Status == JobStatusCreated {
			updates["status"] = JobStatusCancelled
			updates["finished_at"] = &now
			updates["error_message"] = "staged artifact expired before execution"
		}
		if err := s.repo.Update(ctx, job.ID, updates); err != nil {
			fmt.Printf("[TransferJob] mark expired job failed: %v\n", err)
			continue
		}
	}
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

func cleanRemoteDir(value string) string {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return "/"
	}
	cleaned := path.Clean(trimmed)
	if !strings.HasPrefix(cleaned, "/") {
		cleaned = "/" + cleaned
	}
	return cleaned
}

func sanitizeFileName(value string) string {
	name := path.Base(filepath.ToSlash(strings.TrimSpace(value)))
	if name == "." || name == "/" || name == ".." {
		return ""
	}
	return name
}

func dirSize(root string) (int64, error) {
	var total int64
	err := filepath.WalkDir(root, func(item string, entry os.DirEntry, err error) error {
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return nil
			}
			return err
		}
		if entry.IsDir() {
			return nil
		}
		// On Windows the metadata cached by ReadDir can predate writes to open files.
		// Read the current size without following symlinks before releasing quota.
		info, err := os.Lstat(item)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return nil
			}
			return err
		}
		total += info.Size()
		return nil
	})
	if err != nil {
		return 0, err
	}
	return total, nil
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
