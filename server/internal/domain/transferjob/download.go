package transferjob

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"os"
	"path"
	"strings"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/domain/sftp"
	"github.com/easyssh/server/internal/domain/systemconfig"
	"github.com/easyssh/shared/protocol"
	"github.com/easyssh/shared/transferplan"
)

// Selection is immutable execution input in transfer_jobs.detail_json. It does
// not contain a directory snapshot or the archive body.
type downloadSelection struct {
	Paths           []string `json:"paths"`
	ExcludePatterns []string `json:"exclude_patterns,omitempty"`
	Archive         bool     `json:"archive"`
}

func normalizeDownloadSelection(req *CreateDownloadRequest, cfg *systemconfig.SystemConfig) (downloadSelection, error) {
	if req.RetentionDays < 0 || req.RetentionDays > 30 {
		return downloadSelection{}, fmt.Errorf("%w: retention_days must be between 0 and 30", ErrInvalidJobRequest)
	}
	patterns := req.ExcludePatterns
	if patterns == nil {
		patterns = strings.Fields(cfg.DownloadExcludePatterns)
	}
	selection := downloadSelection{Paths: append([]string(nil), req.SourcePaths...), ExcludePatterns: append([]string(nil), patterns...), Archive: len(req.SourcePaths) != 0}
	if req.SourcePath != "" {
		if len(selection.Paths) != 0 {
			return selection, fmt.Errorf("%w: provide source_path or source_paths, not both", ErrInvalidJobRequest)
		}
		selection.Paths = []string{req.SourcePath}
	}
	if len(selection.Paths) == 0 || len(selection.Paths) > min(100, cfg.TransferMaxEntries) || len(selection.ExcludePatterns) > 100 {
		return selection, fmt.Errorf("%w: invalid download selection size", ErrInvalidJobRequest)
	}
	normalized, err := transferplan.Normalize(selection.Paths, selection.ExcludePatterns, selection.Archive)
	if err != nil {
		return downloadSelection{}, fmt.Errorf("%w: %v", ErrInvalidJobRequest, err)
	}
	return downloadSelection(normalized), nil
}

type downloadSource interface {
	GetFileInfo(string) (*sftp.FileInfo, error)
	ListDirectory(string) (*sftp.DirectoryListing, error)
	DownloadFileToArtifactWithContext(context.Context, string, io.Writer, func(int64)) error
}

// downloadTree converts the HTTP service's metadata to the portable planner
// contract without exposing the pooled client or bypassing its access checks.
type downloadTree struct{ downloadSource }
type downloadMetadata struct{ file *sftp.FileInfo }

func (d downloadMetadata) Name() string { return d.file.Name }
func (d downloadMetadata) Size() int64  { return d.file.Size }
func (d downloadMetadata) Mode() os.FileMode {
	mode := d.file.Mode
	if d.file.IsLink {
		mode |= os.ModeSymlink
	}
	if d.file.IsDir {
		mode |= os.ModeDir
	}
	return mode
}
func (d downloadMetadata) ModTime() time.Time { return d.file.ModTime }
func (d downloadMetadata) IsDir() bool        { return d.file.IsDir }
func (d downloadMetadata) Sys() any           { return nil }
func (d downloadTree) Lstat(p string) (os.FileInfo, error) {
	info, err := d.GetFileInfo(p)
	if err != nil {
		return nil, err
	}
	if info == nil {
		return nil, errors.New("missing download file metadata")
	}
	return downloadMetadata{info}, nil
}
func (d downloadTree) ReadDir(p string) ([]os.FileInfo, error) {
	listing, err := d.ListDirectory(p)
	if err != nil {
		return nil, err
	}
	if listing == nil {
		return nil, errors.New("missing directory listing")
	}
	entries := make([]os.FileInfo, len(listing.Files))
	for i, info := range listing.Files {
		if info != nil {
			entries[i] = downloadMetadata{info}
		}
	}
	return entries, nil
}

func planDownload(ctx context.Context, source downloadSource, selection downloadSelection, cfg *systemconfig.SystemConfig) (transferplan.Plan, error) {
	if cfg.TransferMaxStorageGB <= 0 || int64(cfg.TransferMaxStorageGB) > math.MaxInt64>>30 {
		return transferplan.Plan{}, transferplan.ErrQuota
	}
	return transferplan.Build(ctx, downloadTree{source}, transferplan.Selection(selection), transferplan.Limits{
		MaxEntries: cfg.TransferMaxEntries, MaxDepth: cfg.TransferMaxDepth, MaxStorageBytes: int64(cfg.TransferMaxStorageGB) << 30,
	})
}

func (s *service) downloadToArtifact(ctx context.Context, job *TransferJob, source downloadSource, finish func(error) error) error {
	var selection downloadSelection
	if err := json.Unmarshal([]byte(job.DetailJSON), &selection); err != nil {
		return finish(fmt.Errorf("invalid persisted download selection: %w", err))
	}
	cfg, err := s.config(ctx)
	if err != nil {
		return finish(err)
	}
	plan, err := planDownload(ctx, source, selection, cfg)
	if err != nil {
		return finish(err)
	}
	if err := access.Current(ctx).CheckBytes(ctx, access.Requirement{Action: protocol.FilesDownload, ServerID: job.SourceServerID.String()}, plan.Bytes); err != nil {
		return finish(err)
	}
	reservation, err := s.reserveStorage(cfg, plan.StorageBytes, false)
	if err != nil {
		return finish(err)
	}
	defer reservation.Close()
	artifactName := job.FileName
	if plan.Archive {
		artifactName = "files.zip"
		if len(selection.Paths) == 1 {
			base := path.Base(selection.Paths[0])
			if len(base) <= 251 {
				artifactName = base + ".zip"
			}
		}
	}
	localPath, err := s.artifactPath(ctx, cfg, job, "download", artifactName)
	if err != nil {
		return finish(err)
	}
	file, err := os.OpenFile(localPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return finish(err)
	}
	keep := false
	defer func() {
		_ = file.Close()
		if !keep {
			if err := os.Remove(localPath); err != nil && !errors.Is(err, os.ErrNotExist) {
				log.Printf("[TransferJob] remove partial artifact: job=%s error=%v", job.ID, err)
			}
		}
	}()
	job.BytesTotal = plan.Bytes
	job.FilesTotal = plan.Files
	startTime, lastProgress := time.Now(), time.Time{}
	err = writeDownload(ctx, source, plan, reservation.Writer(file), func(loaded int64) {
		job.BytesProcessed = loaded
		job.Progress = transferProgress(loaded, job.BytesTotal)
		now := time.Now()
		if now.Sub(lastProgress) >= 500*time.Millisecond {
			s.updateProgress(ctx, job.ID, JobStageDownloadFromRemote, loaded, job.BytesTotal, startTime)
			lastProgress = now
		}
	})
	if err != nil {
		return finish(err)
	}
	written, err := file.Stat()
	if err != nil {
		return finish(err)
	}
	if err := file.Sync(); err != nil {
		return finish(err)
	}
	if err := file.Close(); err != nil {
		return finish(err)
	}
	job.ArtifactPath, job.ArtifactName, job.ArtifactSize = localPath, artifactName, written.Size()
	keep = true
	return finish(nil)
}

func writeDownload(ctx context.Context, source downloadSource, plan transferplan.Plan, output io.Writer, progress func(int64)) error {
	return transferplan.Write(ctx, plan, output, func(entry transferplan.Entry, w io.Writer) error {
		// Count writes at the archive boundary, not at the network reader.
		return source.DownloadFileToArtifactWithContext(ctx, entry.Remote, w, func(int64) {})
	}, func(n int64) error {
		if progress != nil {
			progress(n)
		}
		return nil
	})
}
