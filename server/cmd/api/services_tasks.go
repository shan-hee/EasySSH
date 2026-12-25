package main

import (
	"context"
	"fmt"
	"time"

	"github.com/easyssh/server/internal/domain/batchtask"
	"github.com/easyssh/server/internal/domain/datasync"
	"github.com/easyssh/server/internal/domain/docker"
	"github.com/easyssh/server/internal/domain/inboxnotification"
	"github.com/easyssh/server/internal/domain/jobqueue"
	"github.com/easyssh/server/internal/domain/localdata"
	"github.com/easyssh/server/internal/domain/opscontext"
	"github.com/easyssh/server/internal/domain/realtime"
	"github.com/easyssh/server/internal/domain/recyclebin"
	"github.com/easyssh/server/internal/domain/retention"
	"github.com/easyssh/server/internal/domain/scheduledtask"
	"github.com/easyssh/server/internal/domain/script"
	"github.com/easyssh/server/internal/domain/server"
	"github.com/easyssh/server/internal/domain/taskcenter"
	"github.com/easyssh/server/internal/domain/taskexecutor"
	"github.com/easyssh/server/internal/domain/taskscheduler"
	"github.com/easyssh/server/internal/pkg/geoip"
)

type taskServices struct {
	batches    batchtask.Service
	events     *realtime.Hub
	startGate  chan struct{}
	queue      jobqueue.Queue
	scheduled  scheduledtask.Service
	runs       taskcenter.Repository
	center     taskcenter.Service
	recycleBin *recyclebin.Service
	retention  *retention.Service
	localData  *localdata.Service
	inbox      inboxnotification.Service
	executor   *taskexecutor.Executor
	scheduler  *taskscheduler.Scheduler
	docker     *docker.Service
	opsContext *opscontext.CollectionService
}

func (tasks *taskServices) configure(ctx context.Context, app host, geo *geoip.Client, identity *identityServices, workspace *workspaceServices, settings *configuration) error {
	// 批量任务服务
	batchTaskRepo := batchtask.NewRepository(app.db, workspace.content)
	tasks.batches = batchtask.NewService(batchTaskRepo, workspace.scripts)
	tasks.events = realtime.NewHub()
	jobQueueRepo := jobqueue.NewRepository(app.db, tasks.events, workspace.content)
	tasks.startGate = make(chan struct{})
	tasks.queue = jobqueue.New(jobQueueRepo, jobqueue.Options{
		Restore:              identity.restoreExecution,
		StartGate:            tasks.startGate,
		MaxConcurrency:       settings.initial.JobQueueMaxConcurrency,
		FallbackPollInterval: 2 * time.Second,
		LeaseDuration:        60 * time.Second,
	})
	tasks.batches.SetQueue(tasks.queue)

	// 定时任务服务
	scheduledTaskRepo := scheduledtask.NewRepository(app.db)
	tasks.scheduled = scheduledtask.NewService(scheduledTaskRepo, workspace.scripts)
	// 统一任务运行中心与站内通知
	workspace.activities.SetPublisher(tasks.events)
	tasks.runs = taskcenter.NewRepository(app.db, workspace.content)
	tasks.center = taskcenter.NewService(tasks.runs, tasks.events)
	tasks.opsContext = opscontext.NewCollectionService(app.db, workspace.opsContext, tasks.center, tasks.queue, workspace.servers, app.cipher, workspace.hostKeys.GetHostKeyPolicy(), tasks.events)
	tasks.recycleBin = &recyclebin.Service{DB: app.db, Restorers: map[string]recyclebin.Restorer{
		recyclebin.KindServer:    server.RestoreArchived,
		recyclebin.KindScript:    script.RestoreArchived,
		recyclebin.KindAISession: (&datasync.Service{Content: workspace.content}).RestoreSession,
	}, Wrap: func(kind string, run func() error) error {
		// Conversation bodies are files; writing them excludes backup and cleanup.
		if kind == recyclebin.KindAISession {
			return workspace.content.WithStorage(run)
		}
		return run()
	}}
	// The only place that deletes finished records by age.
	tasks.retention = &retention.Service{
		Policy: func(ctx context.Context) (retention.Policy, error) {
			current, err := settings.system.Get(ctx)
			if err != nil {
				return retention.Policy{}, err
			}
			return retention.Policy{TaskDays: current.TaskRetentionDays, LogDays: current.LogRetentionDays, DeletedDays: current.DeletedRetentionDays}, nil
		},
		Deleted: func(ctx context.Context, before time.Time) (int64, error) {
			n, err := tasks.recycleBin.Purge(ctx, before)
			if err != nil {
				return n, err
			}
			return n, workspace.content.WithExclusiveStorage(func() error {
				return datasync.PruneSessionHistory(app.db.WithContext(ctx), before)
			})
		},
		Tasks: func(ctx context.Context, before time.Time) (int64, error) {
			result, err := tasks.center.CleanupBefore(ctx, before)
			if err != nil {
				return 0, err
			}
			return result.DeletedCount, nil
		},
		Logs: func(ctx context.Context, before time.Time) (int64, error) {
			return workspace.activities.DeleteOld(ctx, before, "")
		},
		Content: workspace.content.Cleanup,
	}
	var err error
	tasks.localData, err = localdata.NewService(app.info.DataDir, localdata.DefaultDatasets(geo, app.db)...)
	if err != nil {
		return fmt.Errorf("initialize local data sync service: %w", err)
	}
	inboxNotificationRepo := inboxnotification.NewRepository(app.db)
	tasks.inbox = inboxnotification.NewService(inboxNotificationRepo, identity.owners, settings.notifications, nil, tasks.events)

	// 任务执行引擎
	tasks.executor = taskexecutor.NewExecutor(
		workspace.servers,
		workspace.scripts,
		scheduledTaskRepo,
		app.cipher,
		10, // 最大并发数
		tasks.center,
	)
	tasks.executor.SetHostKeyPolicy(workspace.hostKeys.GetHostKeyPolicy())
	tasks.executor.SetQueue(tasks.queue)
	if err := tasks.center.RecoverInterrupted(ctx); err != nil {
		return fmt.Errorf("Failed to recover interrupted task outcomes: %w", err)
	}

	// 注入执行器到批量任务服务
	tasks.batches.SetExecutor(tasks.executor)
	tasks.batches.SetTaskCenter(tasks.center)

	// 任务调度器
	tasks.scheduler = taskscheduler.NewScheduler(app.db, scheduledTaskRepo, tasks.queue, tasks.center, identity.owner.OwnerExecutionScope, workspace.content)

	// 注入调度器到定时任务服务
	tasks.scheduled.SetScheduler(tasks.scheduler)
	tasks.docker = docker.NewService(workspace.monitors, tasks.center, tasks.runs)
	return nil
}
