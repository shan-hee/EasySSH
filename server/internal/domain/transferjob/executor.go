package transferjob

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/domain/jobqueue"
	"github.com/easyssh/shared/protocol"
	"github.com/easyssh/shared/sftputil"
	"github.com/google/uuid"
)

func (s *service) HandleQueueJob(ctx context.Context, queuedJob *jobqueue.Job) error {
	ctx, finishOperation, err := s.beginOperation(ctx)
	if err != nil {
		return err
	}
	defer finishOperation()

	s.storageMu.RLock()
	defer s.storageMu.RUnlock()
	var payload struct {
		JobID uuid.UUID `json:"job_id"`
	}
	if queuedJob == nil {
		return ErrInvalidJobRequest
	}
	if err := json.Unmarshal([]byte(queuedJob.PayloadJSON), &payload); err != nil {
		return err
	}
	job, err := s.repo.GetByID(ctx, payload.JobID)
	if err != nil {
		return err
	}
	if job.Actor != queuedJob.Actor || job.Actor != access.Current(ctx).Actor() {
		return access.ErrForbidden
	}

	// Register before checking source state. Lease redelivery must never run a
	// second executor while the first still owns its SFTP connection.

	ctx, finish, acquired := s.executions.begin(ctx, job.ID)
	if !acquired {
		return errors.New("transfer executor is still active")
	}
	defer finish()

	// Read again after registration: cancellation or a prior worker may have
	// changed the record while this delivery was waiting.
	job, err = s.repo.GetByID(ctx, job.ID)
	if err != nil {
		return err
	}
	switch job.Status {
	case JobStatusCompleted, JobStatusFailed, JobStatusCancelled, JobStatusUnknown:
		return s.syncTaskRun(ctx, job.ID)
	case JobStatusRunning, JobStatusCanceling:
		return s.finishExecution(ctx, job, fmt.Errorf("%w: executor no longer owns an observed result; transfer was not replayed", sftputil.ErrMutationOutcomeUnknown), job.Stage)
	case JobStatusQueued:
	default:
		return fmt.Errorf("%w: transfer job is not queued", ErrInvalidJobRequest)
	}
	release, err := s.limiter.Acquire(ctx, true)
	if err != nil {
		return err
	}
	defer release()
	stage := JobStageTransferToRemote
	if job.Kind == JobKindSFTPDownload {
		stage = JobStageDownloadFromRemote
	}
	if job.Kind != JobKindSFTPUpload && job.Kind != JobKindSFTPDownload && job.Kind != JobKindSFTPTransfer {
		_, err := s.savePreparationFailure(ctx, job, errors.New("unsupported transfer kind"))
		return err
	}
	startedAt := time.Now().UTC()
	updated, err := s.repo.UpdateIfStatus(ctx, job.ID, []JobStatus{JobStatusQueued}, map[string]interface{}{
		"status": JobStatusRunning, "stage": stage, "started_at": &startedAt,
	})
	if err != nil {
		// This worker still owns the local execution slot and has not touched
		// SFTP. Preserve that known fact even if the running CAS committed but
		// its reply was lost; a retry must not invent an unknown remote effect.
		job.Stage, job.StartedAt = stage, &startedAt
		observed := observedOutcome(ctx, job, fmt.Errorf("transfer admission failed before remote I/O: %w", err), stage)
		_, saveErr := s.saveTerminal(ctx, observed, []JobStatus{JobStatusQueued, JobStatusRunning, JobStatusCanceling}, true)
		return saveErr
	}
	if !updated {
		return nil
	}
	job.Status, job.Stage, job.StartedAt = JobStatusRunning, stage, &startedAt
	job.BytesProcessed, job.Progress = 0, 0
	if err := s.syncTaskRun(ctx, job.ID); err != nil {
		return s.finishExecution(ctx, job, err, stage)
	}
	if job.Kind == JobKindSFTPUpload {
		return s.executeUpload(ctx, job)
	}
	if job.Kind == JobKindSFTPTransfer {
		return s.executeRelay(ctx, job)
	}
	return s.executeDownload(ctx, job)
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
	startTime, lastProgress := time.Now(), time.Now()
	err = client.UploadFileWithProgressWithContext(ctx, file, job.TargetPath, func(loaded int64) {
		job.BytesProcessed = loaded
		job.Progress = transferProgress(loaded, job.BytesTotal)
		now := time.Now()
		if now.Sub(lastProgress) < 500*time.Millisecond && loaded < job.BytesTotal {
			return
		}
		s.updateProgress(ctx, job.ID, JobStageTransferToRemote, loaded, job.BytesTotal, startTime)
		lastProgress = now
	})
	// A successful commit wins a late cancellation; a lost commit reply is
	// unknown even when the local context was cancelled at the same time.
	return finish(err)
}

func (s *service) executeDownload(ctx context.Context, job *TransferJob) error {
	finish := func(err error) error {
		stage := JobStageDownloadFromRemote
		if err == nil {
			stage = JobStageReadyForDownload
		}
		return s.finishExecution(ctx, job, err, stage)
	}
	if err := ctx.Err(); err != nil {
		return finish(err)
	}
	if err := s.repo.CheckScheduledStage(ctx, job); err != nil {
		return finish(err)
	}
	if job.SourceServerID == nil {
		return finish(errors.New("source server is required"))
	}
	client, err := s.pool.Get(ctx, *job.SourceServerID, protocol.FilesDownload)
	if err != nil {
		return finish(err)
	}
	defer client.Release()
	return s.downloadToArtifact(ctx, job, client.Client, finish)
}

func (s *service) RejectQueueJob(ctx context.Context, queued *jobqueue.Job, reason error) error {
	ctx, finishOperation, admissionErr := s.beginOperation(ctx)
	if admissionErr != nil {
		return admissionErr
	}
	defer finishOperation()

	var payload struct {
		JobID uuid.UUID `json:"job_id"`
	}
	if err := json.Unmarshal([]byte(queued.PayloadJSON), &payload); err != nil {
		return err
	}
	job, err := s.repo.GetByID(ctx, payload.JobID)
	if err != nil {
		return err
	}
	_, err = s.savePreparationFailure(ctx, job, reason)
	return err
}
