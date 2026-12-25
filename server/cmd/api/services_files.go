package main

import (
	"context"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/api/rest"
	"github.com/easyssh/server/internal/domain/auth"
	"github.com/easyssh/server/internal/domain/jobqueue"
	"github.com/easyssh/server/internal/domain/opscontext"
	"github.com/easyssh/server/internal/domain/sftp"
	"github.com/easyssh/server/internal/domain/ssh"
	"github.com/easyssh/server/internal/domain/taskcenter"
	"github.com/easyssh/server/internal/domain/taskexecutor"
	"github.com/easyssh/server/internal/domain/transferjob"
	"github.com/google/uuid"
)

type fileServices struct {
	limiter     *sftp.TransferLimiter
	credentials *ssh.RuntimeCredentialStore
	sftp        *rest.SFTPHandler
	transfers   transferjob.Service
}

func (files *fileServices) configure(app host, identity *identityServices, workspace *workspaceServices, tasks *taskServices, settings *configuration) error {
	// 共享传输并发限制
	files.limiter = sftp.NewTransferLimiter(settings.initial.TransferMaxConcurrency)
	files.credentials = ssh.NewRuntimeCredentialStore()
	sftpPoolConfig := &sftp.PoolConfig{
		MaxIdleTime:            time.Duration(settings.initial.SFTPMaxIdleTimeSeconds) * time.Second,
		CleanupInterval:        time.Duration(settings.initial.SFTPCleanupIntervalSeconds) * time.Second,
		MaxLifeTime:            time.Duration(settings.initial.SFTPMaxLifeTimeMinutes) * time.Minute,
		ConnTimeout:            time.Duration(settings.initial.SFTPConnTimeoutSeconds) * time.Second,
		MaxSFTPSessionsPerConn: settings.initial.SFTPMaxSessionsPerConn,
	}
	files.sftp = rest.NewSFTPHandler(workspace.servers, workspace.repository, app.cipher, workspace.hostKeys.GetHostKeyPolicy(), sftpPoolConfig, files.credentials, workspace.activities)
	files.sftp.SetTaskCenter(tasks.center)
	files.sftp.SetContentStore(workspace.content)
	tasks.center.SetCanceler(taskcenter.CancelHandlerFunc(func(ctx context.Context, id uuid.UUID) error {
		run, err := tasks.center.Get(ctx, id)
		if err != nil {
			return err
		}
		if run.SourceType == "sftp_delete" {
			return files.sftp.CancelDeleteTask(ctx, id)
		}
		return tasks.executor.CancelTask(ctx, id)
	}))
	transferJobRepo := transferjob.NewRepository(app.db, tasks.events, workspace.content)
	files.transfers = transferjob.NewService(
		transferJobRepo,
		files.sftp.GetPool(),
		workspace.servers,
		settings.system,
		transferjob.ServiceOptions{DataDir: app.info.DataDir, Limiter: files.limiter},
	)
	if err := identity.tickets.RegisterWorkResolver(auth.TicketTypeTransferArtifact, files.transfers.ArtifactRequirements); err != nil {
		return err
	}
	files.transfers.SetTaskCenter(tasks.center)
	files.transfers.SetQueue(tasks.queue)
	tasks.executor.SetTransferJobService(files.transfers)
	tasks.queue.SetAccessRejectionHandler(func(ctx context.Context, job *jobqueue.Job, reason error) error {
		switch job.Kind {
		case taskexecutor.QueueJobKind, "batch.execute":
			// The queue transaction settles only TaskRuns still queued.
			return nil
		case "transfer.execute":
			return files.transfers.RejectQueueJob(ctx, job, reason)
		case opscontext.CollectionJobKind:
			return tasks.opsContext.RejectQueueJob(ctx, job, reason)
		default:
			return access.ErrForbidden
		}
	})
	tasks.queue.Register(taskexecutor.QueueJobKind, tasks.executor.HandleQueueJob)
	tasks.queue.Register("batch.execute", tasks.batches.HandleQueueJob)
	tasks.queue.Register("transfer.execute", files.transfers.HandleQueueJob)
	tasks.queue.Register(opscontext.CollectionJobKind, tasks.opsContext.HandleQueueJob)
	return nil
}
