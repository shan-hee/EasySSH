package transferjob

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/shared/protocol"
	"github.com/google/uuid"
)

type uploadInput struct {
	DeferStart bool `json:"defer_start"`
	Folder     bool `json:"folder,omitempty"`
	Merge      bool `json:"merge,omitempty"`
}

// Persist the target before accepting bytes. Awaiting input is distinct from a
// fully staged scheduled-task input, even though neither has been dispatched.
func (s *service) CreateUploadJob(ctx context.Context, req *CreateUploadRequest) (*TransferJob, error) {
	ctx, done, err := s.beginOperation(ctx)
	if err != nil {
		return nil, err
	}
	defer done()
	if req == nil || req.FileSize < 0 || req.RetentionDays < 0 || req.RetentionDays > 30 ||
		!path.IsAbs(req.TargetPath) || strings.ContainsAny(req.TargetPath, "\x00\\") || len(req.TargetPath) > 4096 ||
		req.FileName == "" || req.FileName == "." || req.FileName == ".." || len(req.FileName) > 255 || strings.ContainsAny(req.FileName, "/\\\x00") {
		return nil, ErrInvalidJobRequest
	}
	// A folder lands as a whole tree, never as a deferred scheduled-task input.
	if req.Merge && !req.Folder || req.Folder && req.DeferStart {
		return nil, ErrInvalidJobRequest
	}
	targetPath := path.Join(req.TargetPath, req.FileName)
	if len(targetPath) > 4096 || len([]rune(strings.TrimSpace(req.Name))) > 160 {
		return nil, ErrInvalidJobRequest
	}
	scope := access.Current(ctx)
	if req.DeferStart && !scope.IsOwner() {
		return nil, access.ErrForbidden
	}
	serverID, err := uuid.Parse(req.ServerID)
	if err != nil || serverID == uuid.Nil {
		return nil, ErrInvalidJobRequest
	}
	requirement := access.Requirement{Action: protocol.FilesUpload, ServerID: serverID.String()}
	if err := scope.CheckBytes(ctx, requirement, req.FileSize); err != nil {
		return nil, err
	}
	if req.Folder {
		if err := scope.Check(ctx, access.Requirement{Action: protocol.FilesWrite, ServerID: serverID.String()}); err != nil {
			return nil, err
		}
	}
	if _, err := s.serverService.GetByID(ctx, scope, serverID); err != nil {
		return nil, err
	}
	cfg, err := s.config(ctx)
	if err != nil {
		return nil, err
	}
	if cfg.MaxFileUploadSize > 0 && req.FileSize > int64(cfg.MaxFileUploadSize)<<20 {
		return nil, fmt.Errorf("%w: file exceeds configured upload limit", ErrInvalidJobRequest)
	}
	days := retentionDays(req.RetentionDays, cfg)
	if !scope.IsOwner() {
		days = cfg.TransferRetentionDays
	}
	expires := time.Now().UTC().AddDate(0, 0, days)
	name := strings.TrimSpace(req.Name)
	if name == "" {
		label := []rune("上传 " + req.FileName)
		if req.Folder {
			label = []rune("上传文件夹 " + req.FileName)
		}
		name = string(label[:min(len(label), 160)])
	}
	filesTotal := 1
	if req.Folder {
		filesTotal = 0 // counted from the manifest when the transfer starts
	}
	detail, err := json.Marshal(uploadInput{DeferStart: req.DeferStart, Folder: req.Folder, Merge: req.Merge})
	if err != nil {
		return nil, err
	}
	job := &TransferJob{
		Actor: scope.Actor(), Name: name, Kind: JobKindSFTPUpload, Runner: "server",
		Status: JobStatusCreated, Stage: JobStageAwaitingInput, TargetServerID: &serverID,
		SourcePath: req.FileName, TargetPath: targetPath, FileName: req.FileName,
		ArtifactName: req.FileName, ArtifactManaged: true, ArtifactExpiresAt: &expires,
		BytesTotal: req.FileSize, FilesTotal: filesTotal, Description: req.Description, DetailJSON: string(detail),
	}
	return s.saveAdmission(ctx, job)
}

func (s *service) UploadJobContent(ctx context.Context, id uuid.UUID, reader io.ReadCloser) (*TransferJob, error) {
	if reader == nil {
		return nil, ErrInvalidJobRequest
	}
	closeReader := sync.OnceFunc(func() { _ = reader.Close() })
	defer closeReader()
	ctx, done, err := s.beginOperation(ctx)
	if err != nil {
		return nil, err
	}
	defer done()
	s.storageMu.RLock()
	defer s.storageMu.RUnlock()
	release, err := s.limiter.Acquire(ctx, false)
	if err != nil {
		return nil, err
	}
	defer release()
	ctx, releaseJob, err := s.beginJob(ctx, id)
	if err != nil {
		return nil, err
	}
	defer releaseJob()
	job, err := s.GetJob(ctx, id)
	if err != nil {
		return nil, err
	}
	if job.Actor != access.Current(ctx).Actor() {
		return nil, access.ErrForbidden
	}
	if job.Kind != JobKindSFTPUpload || job.Status != JobStatusCreated || job.Stage != JobStageAwaitingInput ||
		job.TargetServerID == nil || job.ArtifactPath != "" || job.ScheduledTaskID != nil || job.ArtifactCleanedAt != nil ||
		job.ArtifactExpiresAt == nil || !time.Now().Before(*job.ArtifactExpiresAt) {
		return nil, fmt.Errorf("%w: job is not awaiting upload input", ErrInvalidJobRequest)
	}
	var input uploadInput
	if err := json.Unmarshal([]byte(job.DetailJSON), &input); err != nil {
		return nil, err
	}
	requirement := access.Requirement{Action: protocol.FilesUpload, ServerID: job.TargetServerID.String()}
	requirements := []access.Requirement{requirement}
	if input.Folder {
		requirements = append(requirements, access.Requirement{Action: protocol.FilesWrite, ServerID: job.TargetServerID.String()})
	}
	lease, err := access.Current(ctx).OpenWork(ctx, access.Task, requirements...)
	if err != nil {
		return nil, err
	}
	defer lease.Close(nil)
	ctx = lease.Context()
	if err := access.Current(ctx).CheckBytes(ctx, requirement, job.BytesTotal); err != nil {
		return nil, err
	}
	cfg, err := s.config(ctx)
	if err != nil {
		return nil, err
	}
	reservation, err := s.reserveStorage(cfg, job.BytesTotal, true)
	if err != nil {
		return nil, err
	}
	defer reservation.Close()
	started := time.Now().UTC()
	changed, err := s.repo.ClaimUploadInput(ctx, id, started)
	if err != nil {
		return nil, err
	}
	if !changed {
		return nil, ErrArtifactInUse
	}
	job.Status, job.Stage, job.StartedAt = JobStatusStaging, JobStageStaging, &started
	stop := context.AfterFunc(ctx, closeReader)
	defer stop()
	localPath, err := s.artifactPath(cfg, job, "upload", job.FileName)
	if err != nil {
		return s.savePreparationFailure(ctx, job, err)
	}
	job.ArtifactPath = localPath
	if err := s.stageReader(ctx, job, reader, localPath, reservation); err != nil {
		if info, statErr := os.Stat(localPath); statErr == nil {
			job.ArtifactSize = info.Size()
		}
		return s.savePreparationFailure(ctx, job, err)
	}
	job.ArtifactSize = job.BytesTotal
	if err := ctx.Err(); err != nil {
		return s.savePreparationFailure(ctx, job, err)
	}
	if input.DeferStart {
		job.Status, job.Progress, job.BytesProcessed = JobStatusCreated, 100, job.BytesTotal
	} else {
		job.Status, job.Stage, job.Progress, job.BytesProcessed = JobStatusQueued, JobStageTransferToRemote, 0, 0
	}
	return s.saveStaged(ctx, job)
}

func (s *service) stageReader(ctx context.Context, job *TransferJob, reader io.Reader, localPath string, reservation *storageReservation) (err error) {
	file, err := os.OpenFile(localPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, file.Close()) }()
	report := s.progressReporter(context.WithoutCancel(ctx), job, JobStageStaging)
	writer := &stagingProgressWriter{writer: reservation.Writer(file), report: report}
	input := &ctxReader{ctx: ctx, reader: reader}
	_, err = io.CopyN(writer, input, job.BytesTotal)
	if job.BytesTotal == 0 {
		report(0)
	}
	if err != nil {
		return err
	}
	var extra [1]byte
	if n, err := io.ReadFull(input, extra[:]); n != 0 || err != io.EOF {
		return fmt.Errorf("%w: upload does not match declared file_size", ErrInvalidJobRequest)
	}
	return file.Sync()
}

type stagingProgressWriter struct {
	writer io.Writer
	loaded int64
	report func(int64)
}

func (w *stagingProgressWriter) Write(p []byte) (int, error) {
	n, err := w.writer.Write(p)
	w.loaded += int64(n)
	w.report(w.loaded)
	return n, err
}

type ctxReader struct {
	ctx    context.Context
	reader io.Reader
}

func (r *ctxReader) Read(p []byte) (int, error) {
	select {
	case <-r.ctx.Done():
		return 0, r.ctx.Err()
	default:
	}
	return r.reader.Read(p)
}

func (s *service) executeUpload(ctx context.Context, job *TransferJob) error {
	finish := func(err error) error { return s.finishExecution(ctx, job, err, JobStageTransferToRemote) }
	if err := s.repo.CheckScheduledStage(ctx, job); err != nil {
		return finish(err)
	}
	if err := ctx.Err(); err != nil {
		return finish(err)
	}
	if job.TargetServerID == nil {
		return finish(errors.New("target server is required"))
	}
	if err := access.Current(ctx).CheckBytes(ctx, access.Requirement{Action: protocol.FilesUpload, ServerID: job.TargetServerID.String()}, job.ArtifactSize); err != nil {
		return finish(err)
	}
	var input uploadInput
	if err := json.Unmarshal([]byte(job.DetailJSON), &input); err != nil {
		return finish(err)
	}
	if input.Folder {
		return s.executeFolderUpload(ctx, job, input.Merge)
	}
	file, err := os.Open(job.ArtifactPath)
	if err != nil {
		return finish(err)
	}
	defer file.Close()
	client, err := s.pool.Get(ctx, *job.TargetServerID, protocol.FilesUpload)
	if err != nil {
		return finish(err)
	}
	defer client.Release()
	if job.BytesTotal <= 0 {
		job.BytesTotal = job.ArtifactSize
	}
	err = client.UploadFileWithProgressWithContext(ctx, file, job.TargetPath, s.progressReporter(ctx, job, JobStageTransferToRemote))
	// A successful commit wins a late cancellation; a lost commit reply is
	// unknown even when the local context was cancelled at the same time.
	return finish(err)
}
