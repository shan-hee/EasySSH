package transferjob

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/shared/protocol"
	"github.com/google/uuid"
)

func (s *service) RunScheduledTask(ctx context.Context, req RunScheduledRequest) (*TransferJob, error) {
	if req.TaskRunID == uuid.Nil || req.ScheduledTaskID == uuid.Nil {
		return nil, ErrInvalidJobRequest
	}
	ctx, finishOperation, err := s.beginOperation(ctx)
	if err != nil {
		return nil, err
	}
	defer finishOperation()

	payload, err := parseScheduledPayload(req.PayloadJSON)
	if err != nil {
		return nil, err
	}

	switch req.TaskType {
	case string(JobKindSFTPUpload):
		return s.runScheduledUpload(ctx, req, payload)
	case string(JobKindSFTPDownload):
		return s.runScheduledDownload(ctx, req, payload)
	default:
		return nil, fmt.Errorf("%w: unsupported transfer task type %s", ErrInvalidJobRequest, req.TaskType)
	}
}

func (s *service) ValidateScheduledTask(ctx context.Context, scheduledTaskID uuid.UUID, taskType string, payloadJSON string) error {
	if err := access.Current(ctx).RequireOwner(ctx, protocol.ResourcesManage); err != nil {
		return err
	}
	if taskType != string(JobKindSFTPUpload) && taskType != string(JobKindSFTPDownload) {
		return nil
	}

	payload, err := parseScheduledPayload(payloadJSON)
	if err != nil {
		return err
	}
	switch taskType {
	case string(JobKindSFTPUpload):
		return s.validateScheduledUploadPayload(ctx, scheduledTaskID, payload)
	case string(JobKindSFTPDownload):
		return s.validateScheduledDownloadPayload(ctx, payload)
	default:
		return nil
	}
}

func (s *service) validateScheduledUploadPayload(ctx context.Context, scheduledTaskID uuid.UUID, payload ScheduledPayload) error {
	stagedID, err := uuid.Parse(strings.TrimSpace(payload.StagedJobID))
	if err != nil {
		return fmt.Errorf("%w: staged_job_id is required for SFTP upload tasks", ErrInvalidJobRequest)
	}
	job, err := s.GetJob(ctx, stagedID)
	if err != nil {
		return err
	}
	if !isStagedUpload(job) {
		return fmt.Errorf("%w: staged_job_id must reference a staged upload job", ErrInvalidJobRequest)
	}
	if job.ScheduledTaskID != nil && (scheduledTaskID == uuid.Nil || *job.ScheduledTaskID != scheduledTaskID) {
		return fmt.Errorf("%w: staged upload job is already attached to another scheduled task", ErrInvalidJobRequest)
	}
	if err := checkStagedArtifact(job); err != nil {
		return err
	}
	_, err = s.scheduledUploadTarget(ctx, job, payload.ServerID)
	return err
}

func (s *service) validateScheduledDownloadPayload(ctx context.Context, payload ScheduledPayload) error {
	serverID, err := uuid.Parse(strings.TrimSpace(payload.ServerID))
	if err != nil {
		return fmt.Errorf("%w: server_id is required for SFTP download tasks", ErrInvalidJobRequest)
	}
	if strings.TrimSpace(payload.SourcePath) == "" {
		return fmt.Errorf("%w: source_path is required for SFTP download tasks", ErrInvalidJobRequest)
	}
	if _, err := s.serverService.GetByID(ctx, access.Current(ctx), serverID); err != nil {
		return err
	}
	return nil
}

func (s *service) AttachScheduledTask(ctx context.Context, id uuid.UUID, scheduledTaskID uuid.UUID) error {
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
	s.storageMu.RLock()
	defer s.storageMu.RUnlock()
	s.artifactMu.Lock()
	defer s.artifactMu.Unlock()
	job, err := s.GetJob(ctx, id)
	if err != nil {
		return err
	}
	if !isStagedUpload(job) {
		return fmt.Errorf("%w: scheduled input must be a staged upload job", ErrInvalidJobRequest)
	}
	if job.ScheduledTaskID != nil && *job.ScheduledTaskID != scheduledTaskID {
		return fmt.Errorf("%w: staged upload job is already attached to another scheduled task", ErrInvalidJobRequest)
	}
	if err := checkStagedArtifact(job); err != nil {
		return err
	}
	attached, err := s.repo.AttachScheduledTask(ctx, id, scheduledTaskID)
	if err != nil {
		return err
	}
	if !attached {
		return fmt.Errorf("%w: staged upload job is already attached to another scheduled task", ErrInvalidJobRequest)
	}
	return nil
}

func (s *service) DetachScheduledTask(ctx context.Context, id uuid.UUID) error {
	ctx, finishOperation, admissionErr := s.beginOperation(ctx)
	if admissionErr != nil {
		return admissionErr
	}
	defer finishOperation()

	if err := access.Current(ctx).RequireOwner(ctx, protocol.ResourcesManage); err != nil {
		return err
	}
	s.storageMu.RLock()
	defer s.storageMu.RUnlock()
	s.artifactMu.Lock()
	defer s.artifactMu.Unlock()
	job, err := s.GetJob(ctx, id)
	if err != nil {
		return err
	}
	if !isStagedUpload(job) {
		return ErrInvalidJobRequest
	}
	expiresAt := s.defaultExpiration(ctx)
	return s.repo.Update(ctx, id, map[string]interface{}{
		"scheduled_task_id":   nil,
		"artifact_expires_at": expiresAt,
	})
}

func (s *service) runScheduledUpload(ctx context.Context, req RunScheduledRequest, payload ScheduledPayload) (*TransferJob, error) {
	s.storageMu.RLock()
	defer s.storageMu.RUnlock()
	stagedID, err := uuid.Parse(strings.TrimSpace(payload.StagedJobID))
	if err != nil {
		return nil, fmt.Errorf("%w: staged_job_id is required for scheduled upload", ErrInvalidJobRequest)
	}
	stagedJob, err := s.GetJob(ctx, stagedID)
	if err != nil {
		return nil, err
	}
	actor := access.Current(ctx).Actor()
	if actor.Kind != protocol.Owner || stagedJob.Actor.Kind != protocol.Owner || actor.ID != stagedJob.Actor.ID || stagedJob.ScheduledTaskID == nil || *stagedJob.ScheduledTaskID != req.ScheduledTaskID {
		return nil, ErrForbiddenJob
	}
	if stagedJob.Kind != JobKindSFTPUpload {
		return nil, fmt.Errorf("%w: staged job must be an upload job", ErrInvalidJobRequest)
	}
	if stagedJob.Status != JobStatusCreated && stagedJob.Status != JobStatusCompleted && stagedJob.Status != JobStatusFailed {
		return nil, fmt.Errorf("%w: staged job is not ready for scheduled upload", ErrInvalidJobRequest)
	}
	if err := checkStagedArtifact(stagedJob); err != nil {
		return nil, err
	}

	targetServerID, err := s.scheduledUploadTarget(ctx, stagedJob, payload.ServerID)
	if err != nil {
		return nil, err
	}

	fileName := stagedJob.FileName
	if fileName == "" {
		fileName = stagedJob.ArtifactName
	}
	if fileName == "" {
		fileName = sanitizeFileName(filepath.Base(stagedJob.ArtifactPath))
	}
	if fileName == "" {
		return nil, fmt.Errorf("%w: staged artifact file name is missing", ErrInvalidJobRequest)
	}

	targetPath := stagedJob.TargetPath
	if strings.TrimSpace(payload.TargetPath) != "" {
		targetPath = path.Join(cleanRemoteDir(payload.TargetPath), fileName)
	}
	if strings.TrimSpace(targetPath) == "" {
		return nil, fmt.Errorf("%w: upload target is incomplete", ErrInvalidJobRequest)
	}

	name := strings.TrimSpace(payload.Name)
	if name == "" {
		name = strings.TrimSpace(req.TaskName)
	}
	if name == "" {
		name = fmt.Sprintf("上传 %s", fileName)
	}
	description := strings.TrimSpace(payload.Description)
	if description == "" {
		description = stagedJob.Description
	}
	cfg, err := s.config(ctx)
	if err != nil {
		return nil, err
	}
	expireTime := time.Now().AddDate(0, 0, retentionDays(payload.RetentionDays, cfg))

	detail, _ := json.Marshal(map[string]interface{}{
		"staged_job_id": stagedJob.ID,
	})
	job := &TransferJob{
		Actor:             access.Current(ctx).Actor(),
		Name:              name,
		Kind:              JobKindSFTPUpload,
		Runner:            "server",
		Status:            JobStatusQueued,
		Stage:             JobStageTransferToRemote,
		TargetServerID:    targetServerID,
		SourcePath:        stagedJob.SourcePath,
		TargetPath:        targetPath,
		FileName:          fileName,
		ArtifactName:      fileName,
		ArtifactPath:      stagedJob.ArtifactPath,
		ArtifactSize:      stagedJob.ArtifactSize,
		ArtifactManaged:   false,
		ArtifactExpiresAt: &expireTime,
		BytesTotal:        stagedJob.BytesTotal,
		FilesTotal:        1,
		Description:       description,
		ScheduledTaskID:   &req.ScheduledTaskID,
		TaskRunID:         &req.TaskRunID,
		DetailJSON:        string(detail),
	}
	if job.BytesTotal <= 0 {
		job.BytesTotal = stagedJob.ArtifactSize
	}
	if job.SourcePath == "" {
		job.SourcePath = fileName
	}
	return s.saveAdmission(ctx, job)
}

func (s *service) runScheduledDownload(ctx context.Context, req RunScheduledRequest, payload ScheduledPayload) (*TransferJob, error) {
	if strings.TrimSpace(payload.ServerID) == "" || strings.TrimSpace(payload.SourcePath) == "" {
		return nil, fmt.Errorf("%w: server_id and source_path are required for scheduled download", ErrInvalidJobRequest)
	}
	name := strings.TrimSpace(payload.Name)
	if name == "" {
		name = strings.TrimSpace(req.TaskName)
	}
	return s.CreateDownloadJob(ctx, &CreateDownloadRequest{
		Name:            name,
		ServerID:        payload.ServerID,
		SourcePath:      payload.SourcePath,
		RetentionDays:   payload.RetentionDays,
		Description:     payload.Description,
		ScheduledTaskID: &req.ScheduledTaskID,
		TaskRunID:       &req.TaskRunID,
	})
}

func parseScheduledPayload(raw string) (ScheduledPayload, error) {
	var payload ScheduledPayload
	if strings.TrimSpace(raw) == "null" || json.Unmarshal([]byte(raw), &payload) != nil {
		return payload, fmt.Errorf("%w: payload_json must be a valid JSON object for SFTP tasks", ErrInvalidJobRequest)
	}
	return payload, nil
}

func isStagedUpload(job *TransferJob) bool {
	return job != nil && job.Kind == JobKindSFTPUpload && job.Status == JobStatusCreated && job.ArtifactManaged
}

func isScheduledStagedInput(job *TransferJob) bool {
	return isStagedUpload(job) && job.ScheduledTaskID != nil
}

func checkStagedArtifact(job *TransferJob) error {
	if strings.TrimSpace(job.ArtifactPath) != "" && job.ArtifactCleanedAt == nil {
		if info, err := os.Stat(job.ArtifactPath); err == nil && info.Mode().IsRegular() {
			return nil
		}
	}
	return fmt.Errorf("%w: staged artifact is missing", ErrInvalidJobRequest)
}

func (s *service) scheduledUploadTarget(ctx context.Context, job *TransferJob, override string) (*uuid.UUID, error) {
	if strings.TrimSpace(override) == "" {
		if job.TargetServerID == nil {
			return nil, fmt.Errorf("%w: server_id is required for SFTP upload tasks", ErrInvalidJobRequest)
		}
		return job.TargetServerID, nil
	}
	id, err := uuid.Parse(strings.TrimSpace(override))
	if err != nil {
		return nil, fmt.Errorf("%w: invalid server_id", ErrInvalidJobRequest)
	}
	if _, err := s.serverService.GetByID(ctx, access.Current(ctx), id); err != nil {
		return nil, err
	}
	return &id, nil
}
