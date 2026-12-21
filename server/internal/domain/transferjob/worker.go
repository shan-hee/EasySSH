package transferjob

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/domain/jobqueue"
	"github.com/easyssh/shared/sftputil"
	"github.com/google/uuid"
)

func (s *service) queuedTransfer(ctx context.Context, queued *jobqueue.Job) (*TransferJob, error) {
	var payload struct {
		JobID uuid.UUID `json:"job_id"`
	}
	if queued == nil || json.Unmarshal([]byte(queued.PayloadJSON), &payload) != nil || payload.JobID == uuid.Nil {
		return nil, ErrInvalidJobRequest
	}
	job, err := s.repo.GetByID(ctx, payload.JobID)
	if err != nil {
		return nil, err
	}
	if job.Actor != queued.Actor {
		return nil, access.ErrForbidden
	}
	return job, nil
}

func (s *service) HandleQueueJob(ctx context.Context, queuedJob *jobqueue.Job) error {
	ctx, finishOperation, err := s.beginOperation(ctx)
	if err != nil {
		return err
	}
	defer finishOperation()

	s.storageMu.RLock()
	defer s.storageMu.RUnlock()
	job, err := s.queuedTransfer(ctx, queuedJob)
	if err != nil {
		return err
	}
	if job.Actor != access.Current(ctx).Actor() {
		return access.ErrForbidden
	}

	// Register before checking source state. Lease redelivery must never run a
	// second executor while the first still owns its SFTP connection.
	ctx, releaseJob, err := s.beginJob(ctx, job.ID)
	if err != nil {
		return fmt.Errorf("transfer executor is still active: %w", err)
	}
	defer releaseJob()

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

func (s *service) RejectQueueJob(ctx context.Context, queued *jobqueue.Job, reason error) error {
	ctx, finishOperation, admissionErr := s.beginOperation(ctx)
	if admissionErr != nil {
		return admissionErr
	}
	defer finishOperation()

	job, err := s.queuedTransfer(ctx, queued)
	if err != nil {
		return err
	}
	_, err = s.savePreparationFailure(ctx, job, reason)
	return err
}
