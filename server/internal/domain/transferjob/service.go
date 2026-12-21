package transferjob

import (
	"context"
	"errors"
	"fmt"
	"io"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/domain/jobqueue"
	"github.com/easyssh/server/internal/domain/server"
	"github.com/easyssh/server/internal/domain/sftp"
	"github.com/easyssh/server/internal/domain/systemconfig"
	"github.com/easyssh/server/internal/domain/taskcenter"
	"github.com/easyssh/shared/protocol"
	"github.com/google/uuid"
)

var (
	ErrInvalidJobRequest = errors.New("invalid transfer job request")
	ErrForbiddenJob      = errors.New("transfer job is outside the access scope")
	ErrArtifactNotReady  = errors.New("transfer artifact is not ready")
	ErrArtifactInUse     = errors.New("transfer artifact is in use")
)

type Service interface {
	ArtifactRequirements(context.Context, access.Scope, string) ([]access.Requirement, error)
	SnapshotStorage(fn func() error) error
	ConfigureStorage(context.Context, *systemconfig.SystemConfig) error
	CreateUploadJob(ctx context.Context, req *CreateUploadRequest) (*TransferJob, error)
	UploadJobContent(ctx context.Context, id uuid.UUID, reader io.ReadCloser) (*TransferJob, error)
	CreateRelayJob(context.Context, *protocol.TransferRelayInput) (*TransferJob, error)
	CreateDownloadJob(ctx context.Context, req *CreateDownloadRequest) (*TransferJob, error)
	ValidateScheduledTask(ctx context.Context, scheduledTaskID uuid.UUID, taskType string, payloadJSON string) error
	RunScheduledTask(ctx context.Context, req RunScheduledRequest) (*TransferJob, error)
	ListJobs(ctx context.Context, req *ListRequest) (*ListResponse, error)
	GetStatistics(ctx context.Context) (*protocol.TransferStatistics, error)
	GetJob(ctx context.Context, id uuid.UUID) (*TransferJob, error)
	AttachScheduledTask(ctx context.Context, id uuid.UUID, scheduledTaskID uuid.UUID) error
	DetachScheduledTask(ctx context.Context, id uuid.UUID) error
	CancelJob(ctx context.Context, id uuid.UUID) error
	DeleteJob(ctx context.Context, id uuid.UUID) error
	DeleteScheduledInputJob(ctx context.Context, id uuid.UUID, scheduledTaskID uuid.UUID) error
	GetArtifact(ctx context.Context, id uuid.UUID) (*TransferJob, string, error)
	RecoverInterrupted(ctx context.Context) error
	StartMaintenance(ctx context.Context)
	Stop(context.Context) error
	SetTaskCenter(service taskcenter.Service)
	SetQueue(queue jobqueue.Enqueuer)
	HandleQueueJob(ctx context.Context, job *jobqueue.Job) error
	RejectQueueJob(context.Context, *jobqueue.Job, error) error
}

type service struct {
	artifactMu    sync.Mutex
	budget        storageBudget
	stagingMu     sync.Mutex
	staging       map[uuid.UUID]context.CancelFunc
	storageMu     sync.RWMutex
	repo          Repository
	pool          *sftp.Pool
	serverService server.Service
	systemConfig  systemconfig.Service
	taskRuns      taskcenter.Service
	queue         jobqueue.Enqueuer
	dataDir       string
	limiter       *sftp.TransferLimiter

	lifecycleMu sync.Mutex
	operations  map[uuid.UUID]context.CancelFunc
	workers     sync.WaitGroup
	stopped     bool
	startOnce   sync.Once
	stopOnce    sync.Once
	stopDone    chan struct{}
}

func (s *service) SetTaskCenter(service taskcenter.Service) { s.taskRuns = service }

func (s *service) SetQueue(queue jobqueue.Enqueuer) { s.queue = queue }

type ServiceOptions struct {
	DataDir string
	Limiter *sftp.TransferLimiter
}

func NewService(
	repo Repository,
	pool *sftp.Pool,
	serverService server.Service,
	systemConfig systemconfig.Service,
	options ServiceOptions,
) Service {
	return &service{
		repo:          repo,
		pool:          pool,
		serverService: serverService,
		systemConfig:  systemConfig,
		dataDir:       options.DataDir,
		limiter:       options.Limiter,
	}
}

func (s *service) ListJobs(ctx context.Context, req *ListRequest) (*ListResponse, error) {
	return s.repo.List(ctx, req)
}

func (s *service) GetStatistics(ctx context.Context) (*protocol.TransferStatistics, error) {
	return s.repo.GetStatistics(ctx)
}

func (s *service) GetJob(ctx context.Context, id uuid.UUID) (*TransferJob, error) {
	return s.repo.GetVisible(ctx, id)
}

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
	// The source CAS arbitrates with executor admission. Only work which has
	// not started can become cancelled immediately; running work must settle.
	for {
		if isScheduledStagedInput(job) {
			return fmt.Errorf("%w: scheduled transfer inputs are managed by their scheduled task", ErrInvalidJobRequest)
		}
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
	s.stagingMu.Lock()
	if cancel := s.staging[id]; cancel != nil {
		cancel()
	}
	s.stagingMu.Unlock()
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
	if !isStagedUpload(job) {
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
		if !isStagedUpload(job) || job.ScheduledTaskID != nil && *job.ScheduledTaskID != *scheduledTaskID {
			return ErrInvalidJobRequest
		}
	}
	if job.Status == JobStatusStaging || job.Status == JobStatusQueued || job.Status == JobStatusRunning || job.Status == JobStatusCanceling {
		return fmt.Errorf("%w: active transfer jobs must be cancelled before deletion", ErrInvalidJobRequest)
	}
	if job.ArtifactManaged {
		cfg, err := s.config(ctx)
		if err != nil {
			return err
		}
		if err := s.removeJobFiles(ctx, cfg, job); err != nil {
			return err
		}
	}
	return s.repo.Delete(ctx, job.ID)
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
