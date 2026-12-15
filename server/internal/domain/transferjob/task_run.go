package transferjob

import (
	"context"
	"encoding/json"
	"fmt"
	"log"

	"github.com/easyssh/server/internal/domain/taskcenter"
	"github.com/google/uuid"
)

func (s *service) ensureTaskRun(ctx context.Context, job *TransferJob) error {
	if s.taskRuns == nil || job == nil || job.TaskRunID != nil || job.Status == JobStatusCreated || job.Status == JobStatusStaging {
		return nil
	}
	attached, err := s.repo.EnsureTaskRun(ctx, job.ID)
	if err != nil {
		return err
	}
	job.TaskRunID = attached.TaskRunID
	return nil
}

func (s *service) syncTaskRun(ctx context.Context, jobID uuid.UUID) error {
	if s.taskRuns == nil {
		return nil
	}
	job, err := s.repo.GetByID(ctx, jobID)
	if err != nil {
		return err
	}
	if err := s.ensureTaskRun(ctx, job); err != nil {
		log.Printf("[TransferJob] attach task run failed: job=%s error=%v", job.ID, err)
		return err
	}
	if job.TaskRunID == nil || *job.TaskRunID == uuid.Nil {
		return nil
	}
	resultJSON, _ := json.Marshal(map[string]interface{}{
		"job_id": job.ID, "kind": job.Kind, "source_path": job.SourcePath, "target_path": job.TargetPath,
		"result_path": job.ResultPath, "bytes_processed": job.BytesProcessed, "bytes_completed": job.BytesCompleted,
		"files_total": job.FilesTotal, "files_completed": job.FilesCompleted,
	})
	successCount := job.FilesCompleted
	progressJSON, _ := json.Marshal(map[string]interface{}{
		"bytes_total":     job.BytesTotal,
		"bytes_processed": job.BytesProcessed,
		"speed_bps":       job.SpeedBps,
		"bytes_completed": job.BytesCompleted,
		"files_total":     job.FilesTotal,
		"files_completed": job.FilesCompleted,
		"result_path":     job.ResultPath,
	})
	if job.Status == JobStatusCompleted || job.Status == JobStatusFailed || job.Status == JobStatusCancelled || job.Status == JobStatusUnknown {
		if err := s.taskRuns.UpdateProgress(ctx, *job.TaskRunID, job.Progress, string(job.Stage), string(progressJSON), job.FilesCompleted, 0); err != nil {
			return err
		}
	}
	switch job.Status {
	case JobStatusCanceling:
		if err := s.taskRuns.MarkTransferCanceling(ctx, *job.TaskRunID); err != nil {
			return err
		}
		return s.taskRuns.UpdateProgress(ctx, *job.TaskRunID, job.Progress, string(job.Stage), string(progressJSON), job.FilesCompleted, 0)
	case JobStatusRunning:
		if err := s.taskRuns.Start(ctx, *job.TaskRunID, string(job.Stage)); err != nil {
			return err
		}
		return s.taskRuns.UpdateProgress(ctx, *job.TaskRunID, job.Progress, string(job.Stage), string(progressJSON), job.FilesCompleted, 0)
	case JobStatusQueued, JobStatusStaging:
		return s.taskRuns.UpdateProgress(ctx, *job.TaskRunID, job.Progress, string(job.Stage), string(progressJSON), job.FilesCompleted, 0)
	case JobStatusCompleted:
		return s.taskRuns.CompleteTransfer(ctx, *job.TaskRunID, taskcenter.StatusSucceeded, string(resultJSON), "", "", successCount, 0)
	case JobStatusFailed:
		return s.taskRuns.CompleteTransfer(ctx, *job.TaskRunID, taskcenter.StatusFailed, string(resultJSON), "transfer_failed", job.ErrorMessage, successCount, 1)
	case JobStatusUnknown:
		return s.taskRuns.CompleteTransfer(ctx, *job.TaskRunID, taskcenter.StatusUnknown, string(resultJSON), "transfer_outcome_unknown", job.ErrorMessage, successCount, 0)
	case JobStatusCancelled:
		return s.taskRuns.CompleteTransfer(ctx, *job.TaskRunID, taskcenter.StatusCanceled, string(resultJSON), "", job.ErrorMessage, successCount, 0)
	}
	return nil
}

func transferJobResource(job *TransferJob) string {
	if job == nil {
		return ""
	}
	if job.TargetPath != "" {
		return fmt.Sprintf("%s -> %s", job.SourcePath, job.TargetPath)
	}
	return job.SourcePath
}
