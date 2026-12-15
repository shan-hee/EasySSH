package transferjob

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/shared/protocol"
	"github.com/google/uuid"
)

func (s *service) CancelJob(ctx context.Context, id uuid.UUID) error {
	ctx, finishOperation, admissionErr := s.beginOperation(ctx)
	if admissionErr != nil {
		return admissionErr
	}
	defer finishOperation()
	ctx, cancelDeadline := context.WithTimeout(ctx, 5*time.Second)
	defer cancelDeadline()

	job, err := s.GetJob(ctx, id)
	if err != nil {
		return err
	}
	if isScheduledStagedInput(job) {
		return fmt.Errorf("%w: scheduled transfer inputs are managed by their scheduled task", ErrInvalidJobRequest)
	}
	// The source CAS arbitrates with executor admission. Only work which has
	// not started can become cancelled immediately; running work must settle.
	for {
		status, ok := cancellationStatus(job.Status)
		if !ok {
			return fmt.Errorf("%w: transfer job is not cancellable", ErrInvalidJobRequest)
		}
		if job.Status == JobStatusCanceling || job.Status == JobStatusCancelled {
			break
		}
		updates := map[string]interface{}{"status": status, "error_message": "cancellation requested"}
		if status == JobStatusCancelled {
			now := time.Now().UTC()
			updates["finished_at"], updates["speed_bps"] = &now, 0
		}
		updated, err := s.repo.UpdateIfStatus(ctx, id, []JobStatus{job.Status}, updates)
		if err != nil {
			return err
		}
		if updated {
			break
		}
		job, err = s.GetJob(ctx, id)
		if err != nil {
			return err
		}
	}

	s.executions.cancel(id)

	var queueErr error
	if s.queue != nil {
		queueErr = s.queue.CancelBySource(ctx, "transfer_job", id.String())
	}
	finishCtx, cancelFinish := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancelFinish()
	return errors.Join(queueErr, s.syncTaskRun(finishCtx, id))
}

func cancellationStatus(status JobStatus) (JobStatus, bool) {
	switch status {
	case JobStatusCreated, JobStatusQueued, JobStatusCancelled:
		return JobStatusCancelled, true
	case JobStatusStaging, JobStatusRunning, JobStatusCanceling:
		return JobStatusCanceling, true
	default:
		return status, false
	}
}

func (s *service) DeleteJob(ctx context.Context, id uuid.UUID) error {
	ctx, finishOperation, admissionErr := s.beginOperation(ctx)
	if admissionErr != nil {
		return admissionErr
	}
	defer finishOperation()

	job, err := s.GetJob(ctx, id)
	if err != nil {
		return err
	}
	if isScheduledStagedInput(job) {
		return fmt.Errorf("%w: scheduled transfer inputs are managed by their scheduled task", ErrInvalidJobRequest)
	}
	return s.deleteLoadedJob(ctx, job, nil)
}

func (s *service) DeleteScheduledInputJob(ctx context.Context, id uuid.UUID, scheduledTaskID uuid.UUID) error {
	ctx, finishOperation, admissionErr := s.beginOperation(ctx)
	if admissionErr != nil {
		return admissionErr
	}
	defer finishOperation()

	if err := access.Current(ctx).RequireOwner(ctx, protocol.ResourcesManage); err != nil {
		return err
	}
	if scheduledTaskID == uuid.Nil {
		return fmt.Errorf("%w: scheduled_task_id is required", ErrInvalidJobRequest)
	}
	job, err := s.GetJob(ctx, id)
	if err != nil {
		return err
	}
	if job.ScheduledTaskID != nil && *job.ScheduledTaskID != scheduledTaskID {
		return fmt.Errorf("%w: staged upload job is attached to another scheduled task", ErrInvalidJobRequest)
	}
	if job.Kind != JobKindSFTPUpload || job.Status != JobStatusCreated || !job.ArtifactManaged {
		return fmt.Errorf("%w: scheduled input must be a staged upload job", ErrInvalidJobRequest)
	}
	return s.deleteLoadedJob(ctx, job, &scheduledTaskID)
}

func (s *service) deleteLoadedJob(ctx context.Context, job *TransferJob, scheduledTaskID *uuid.UUID) error {
	s.storageMu.RLock()
	defer s.storageMu.RUnlock()
	if job == nil {
		return ErrJobNotFound
	}
	s.artifactMu.Lock()
	defer s.artifactMu.Unlock()
	current, err := s.repo.GetByID(ctx, job.ID)
	if err != nil {
		return err
	}
	job = current
	if scheduledTaskID == nil && isScheduledStagedInput(job) {
		return ErrInvalidJobRequest
	}
	if scheduledTaskID != nil {
		if job.Kind != JobKindSFTPUpload || job.Status != JobStatusCreated || !job.ArtifactManaged || job.ScheduledTaskID != nil && *job.ScheduledTaskID != *scheduledTaskID {
			return ErrInvalidJobRequest
		}
	}
	if job.Status == JobStatusStaging || job.Status == JobStatusQueued || job.Status == JobStatusRunning || job.Status == JobStatusCanceling {
		return fmt.Errorf("%w: active transfer jobs must be cancelled before deletion", ErrInvalidJobRequest)
	}
	if job.ArtifactManaged && strings.TrimSpace(job.ArtifactPath) != "" {
		inUse, err := s.repo.HasActiveArtifactReference(ctx, job.ArtifactPath, job.ID)
		if err != nil {
			return err
		}
		if inUse {
			return fmt.Errorf("%w: transfer artifact is in use by an active job", ErrArtifactInUse)
		}
	}
	if err := s.removeJobFiles(ctx, job); err != nil {
		return err
	}
	if err := s.repo.Delete(ctx, job.ID); err != nil {
		return err
	}

	return nil
}
