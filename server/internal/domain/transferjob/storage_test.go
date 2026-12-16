package transferjob

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/easyssh/server/internal/domain/systemconfig"
	"github.com/google/uuid"
)

type transferConfigFixture struct {
	systemconfig.Service
	cleanup bool
}

func (f *transferConfigFixture) Get(context.Context) (*systemconfig.SystemConfig, error) {
	return &systemconfig.SystemConfig{TransferCleanupEnabled: f.cleanup}, nil
}

func TestExpiryDefersManagedCleanupUntilReenabled(t *testing.T) {
	ctx, svc, _, req := uploadFixture(t)
	s := svc.(*service)
	settings := &transferConfigFixture{}
	s.systemConfig = settings
	req.DeferStart = true
	job, err := s.CreateUploadJob(ctx, req)
	if err != nil {
		t.Fatal(err)
	}
	job, err = s.UploadJobContent(ctx, job.ID, io.NopCloser(strings.NewReader("payload")))
	if err != nil {
		t.Fatal(err)
	}
	expires := time.Now().UTC().Add(-time.Hour)
	if err := s.repo.Update(ctx, job.ID, map[string]any{"artifact_expires_at": &expires}); err != nil {
		t.Fatal(err)
	}

	s.cleanupExpired(ctx)
	expired, err := s.GetJob(ctx, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if expired.Status != JobStatusCancelled || expired.FinishedAt == nil || expired.ArtifactCleanedAt != nil || expired.ArtifactSize != 7 {
		t.Fatalf("expiry incorrectly marked a retained file as cleaned: %+v", expired)
	}
	if data, err := os.ReadFile(job.ArtifactPath); err != nil || string(data) != "payload" {
		t.Fatalf("retained file: %q %v", data, err)
	}
	pending, err := s.repo.FindExpired(ctx, time.Now(), 1, false)
	if err != nil || len(pending) != 0 {
		t.Fatalf("deferred artifact blocked the next batch: %v %v", pending, err)
	}

	settings.cleanup = true
	s.cleanupExpired(ctx)
	cleaned, err := s.GetJob(ctx, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if cleaned.ArtifactCleanedAt == nil || cleaned.ArtifactSize != 0 || cleaned.ArtifactPath != "" ||
		cleaned.Status != expired.Status || cleaned.FinishedAt == nil || !cleaned.FinishedAt.Equal(*expired.FinishedAt) {
		t.Fatalf("cleanup did not settle storage independently of the outcome: %+v", cleaned)
	}
	if _, err := os.Stat(job.ArtifactPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("managed file survived: %v", err)
	}
}

func TestArtifactCleanupCannotRemoveAnotherStorageRoot(t *testing.T) {
	s := &service{dataDir: t.TempDir()}
	job := &TransferJob{ID: uuid.New(), ArtifactManaged: true}
	job.ArtifactPath = filepath.Join(t.TempDir(), job.ID.String(), "upload", "file")
	if err := os.MkdirAll(filepath.Dir(job.ArtifactPath), 0750); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(job.ArtifactPath, []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := s.removeJobFiles(t.Context(), &systemconfig.SystemConfig{}, job); !errors.Is(err, ErrInvalidJobRequest) {
		t.Fatalf("cleanup accepted an old storage root: %v", err)
	}
	if _, err := os.Stat(job.ArtifactPath); err != nil {
		t.Fatal(err)
	}
}

type progressCounter struct {
	Repository
	writes int
}

func (r *progressCounter) UpdateIfStatus(context.Context, uuid.UUID, []JobStatus, map[string]any) (bool, error) {
	r.writes++
	return true, nil
}

func TestProgressReportsCompletionOnce(t *testing.T) {
	for _, size := range []int64{0, 7} {
		repo := &progressCounter{}
		s := &service{repo: repo}
		job := &TransferJob{ID: uuid.New(), BytesTotal: size}
		report := s.progressReporter(t.Context(), job, JobStageStaging)
		report(size)
		report(size)
		if repo.writes != 1 || job.BytesProcessed != size || job.Progress != transferProgress(size, size) {
			t.Fatalf("size=%d writes=%d progress=%d", size, repo.writes, job.Progress)
		}
	}
}
