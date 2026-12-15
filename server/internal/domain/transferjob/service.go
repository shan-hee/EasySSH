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
	artifactMu sync.Mutex
	budget     storageBudget

	executions jobExecutions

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

func (s *service) CreateDownloadJob(ctx context.Context, req *CreateDownloadRequest) (*TransferJob, error) {
	ctx, finishOperation, err := s.beginOperation(ctx)
	if err != nil {
		return nil, err
	}
	defer finishOperation()

	if req == nil {
		return nil, ErrInvalidJobRequest
	}
	sourceServerID, err := uuid.Parse(strings.TrimSpace(req.ServerID))
	if err != nil {
		return nil, fmt.Errorf("%w: invalid server_id", ErrInvalidJobRequest)
	}
	lease, err := access.Current(ctx).OpenWork(ctx, access.Task, access.Requirement{Action: protocol.FilesDownload, ServerID: sourceServerID.String()})
	if err != nil {
		return nil, err
	}
	defer lease.Close(nil)
	ctx = lease.Context()
	if err := access.Current(ctx).CheckBytes(ctx, access.Requirement{Action: protocol.FilesDownload, ServerID: sourceServerID.String()}, 1); err != nil {
		return nil, err
	}
	if _, err := s.serverService.GetByID(ctx, access.Current(ctx), sourceServerID); err != nil {
		return nil, err
	}
	cfg, err := s.config(ctx)
	if err != nil {
		return nil, err
	}
	selection, err := normalizeDownloadSelection(req, cfg)
	if err != nil {
		return nil, err
	}
	detail, err := json.Marshal(selection)
	if err != nil {
		return nil, err
	}
	sourcePath := selection.Paths[0]
	fileName := sanitizeFileName(path.Base(sourcePath))
	if selection.Archive {
		fileName = "files.zip"
	}

	if !access.Current(ctx).IsOwner() {
		req.RetentionDays = cfg.TransferRetentionDays
	}
	now := time.Now()
	expiresAt := now.AddDate(0, 0, retentionDays(req.RetentionDays, cfg))
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = fmt.Sprintf("下载 %s", fileName)
	}
	job := &TransferJob{
		Actor:             access.Current(ctx).Actor(),
		Name:              name,
		Kind:              JobKindSFTPDownload,
		Runner:            "server",
		Status:            JobStatusQueued,
		Stage:             JobStageDownloadFromRemote,
		SourceServerID:    &sourceServerID,
		SourcePath:        sourcePath,
		TargetPath:        fileName,
		FileName:          fileName,
		ArtifactName:      fileName,
		ArtifactManaged:   true,
		ArtifactExpiresAt: &expiresAt,
		Description:       req.Description,
		ScheduledTaskID:   req.ScheduledTaskID,
		TaskRunID:         req.TaskRunID,
	}
	job.DetailJSON = string(detail)

	return s.saveAdmission(ctx, job)
}

func (s *service) ListJobs(ctx context.Context, req *ListRequest) (*ListResponse, error) {
	return s.repo.List(ctx, req)
}

func (s *service) GetStatistics(ctx context.Context) (*protocol.TransferStatistics, error) {
	stats, err := s.repo.GetStatistics(ctx)
	if err != nil {
		return nil, err
	}
	return stats, nil
}

func (s *service) GetJob(ctx context.Context, id uuid.UUID) (*TransferJob, error) {
	return s.repo.GetVisible(ctx, id)
}

func (s *service) GetArtifact(ctx context.Context, id uuid.UUID) (*TransferJob, string, error) {
	job, err := s.GetJob(ctx, id)
	if err != nil {
		return nil, "", err
	}
	if job.ArtifactPath == "" || job.Status != JobStatusCompleted {
		return nil, "", ErrArtifactNotReady
	}
	if job.ArtifactExpiresAt != nil && time.Now().After(*job.ArtifactExpiresAt) {
		return nil, "", ErrArtifactNotReady
	}
	if _, err := os.Stat(job.ArtifactPath); err != nil {
		return nil, "", ErrArtifactNotReady
	}
	return job, job.ArtifactPath, nil
}

func (s *service) RecoverInterrupted(ctx context.Context) error {
	jobs, err := s.repo.RecoverInterrupted(ctx)
	if err != nil {
		return err
	}
	for _, job := range jobs {
		if err := s.syncTaskRun(ctx, job.ID); err != nil {
			return err
		}
	}
	return nil
}
