package main

import (
	"context"
	"fmt"
	"log"
	"net"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/server/internal/api/rest"
	"github.com/easyssh/server/internal/api/routes"
	"github.com/easyssh/server/internal/api/ws"
	"github.com/easyssh/server/internal/domain/aichat"
	"github.com/easyssh/server/internal/domain/aichat/runtime"
	"github.com/easyssh/server/internal/domain/aiconfig"
	"github.com/easyssh/server/internal/domain/auditlog"
	"github.com/easyssh/server/internal/domain/auth"
	"github.com/easyssh/server/internal/domain/automation"
	"github.com/easyssh/server/internal/domain/batchtask"
	"github.com/easyssh/server/internal/domain/chatbridge"
	"github.com/easyssh/server/internal/domain/completion"
	"github.com/easyssh/server/internal/domain/content"
	"github.com/easyssh/server/internal/domain/dashboard"
	"github.com/easyssh/server/internal/domain/datasync"
	"github.com/easyssh/server/internal/domain/docker"
	"github.com/easyssh/server/internal/domain/grant"
	"github.com/easyssh/server/internal/domain/inboxnotification"
	"github.com/easyssh/server/internal/domain/jobqueue"
	"github.com/easyssh/server/internal/domain/monitor"
	"github.com/easyssh/server/internal/domain/monitoring"
	"github.com/easyssh/server/internal/domain/notificationconfig"
	"github.com/easyssh/server/internal/domain/operationrecord"
	"github.com/easyssh/server/internal/domain/rdp"
	"github.com/easyssh/server/internal/domain/realtime"
	"github.com/easyssh/server/internal/domain/scheduledtask"
	"github.com/easyssh/server/internal/domain/script"
	"github.com/easyssh/server/internal/domain/security"
	"github.com/easyssh/server/internal/domain/server"
	"github.com/easyssh/server/internal/domain/sftp"
	"github.com/easyssh/server/internal/domain/ssh"
	"github.com/easyssh/server/internal/domain/sshhostkey"
	"github.com/easyssh/server/internal/domain/sshkey"
	"github.com/easyssh/server/internal/domain/systemconfig"
	"github.com/easyssh/server/internal/domain/taskcenter"
	"github.com/easyssh/server/internal/domain/taskexecutor"
	"github.com/easyssh/server/internal/domain/taskscheduler"
	"github.com/easyssh/server/internal/domain/transferjob"
	"github.com/easyssh/server/internal/domain/vnc"
	"github.com/easyssh/server/internal/infra/config"
	"github.com/easyssh/server/internal/pkg/geoip"
	"github.com/easyssh/server/internal/platform"
	"github.com/easyssh/shared/instanceactivation"
	"github.com/easyssh/shared/protocol"
	"github.com/easyssh/shared/secretcrypto"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// runApplication wires domain services and owns their lifetime. Resources
// unwind in reverse order on both startup failure and normal shutdown.
func runApplication(cfg *config.Config, database *gorm.DB, launcher *instanceactivation.Client, pingDB func(context.Context) error) error {
	runtimeInfo := platform.NewRuntimeInfo(platform.RuntimeOptions{
		DataDir: maintenanceDataDir(cfg),
		Version: readAppVersion(),
	})

	encryptor, err := crypto.NewEncryptor(cfg.Server.EncryptionKey)
	if err != nil {
		return fmt.Errorf("create encryptor: %w", err)
	}
	if launcher != nil {
		if err := rest.VerifyStoredCredentials(context.Background(), database, encryptor); err != nil {
			return err
		}
	}

	systemConfigRepo := systemconfig.NewRepository(database)
	systemConfigService := systemconfig.NewService(systemConfigRepo)
	systemCfg, err := systemConfigService.Get(context.Background())
	if err != nil {
		return fmt.Errorf("load system config: %w", err)
	}
	securityRepo := security.NewRepository(database)
	securityService := security.NewService(securityRepo)
	securityCfg, err := securityService.Get(context.Background())
	if err != nil {
		return fmt.Errorf("load security config: %w", err)
	}

	geoipClient := geoip.NewClient()

	accessRuntime := access.NewRuntime()
	defer accessRuntime.Close()
	authRepo := auth.NewRepository(database)
	authService, err := auth.NewService(database, encryptor, accessRuntime)
	if err != nil {
		return err
	}
	grantService := grant.NewService(database, grant.NewResourceCatalog(encryptor), accessRuntime, encryptor)
	ticketService := auth.NewTicketService(database, auth.TicketConfig{TTL: 30 * time.Second}, accessRuntime, func(ctx context.Context, actor protocol.Actor) (access.Scope, error) {
		if actor.Kind == protocol.Visitor {
			return grantService.Restore(ctx, actor)
		}
		return authService.Restore(ctx, actor)
	})

	notificationConfigRepo := notificationconfig.NewRepository(database)
	notificationConfigService := notificationconfig.NewService(notificationConfigRepo, encryptor)

	aiConfigRepo := aiconfig.NewRepository(database, encryptor)
	aiConfigService := aiconfig.NewService(aiConfigRepo, encryptor)

	configureLogin(database, authService, authRepo, securityCfg, geoipClient, notificationConfigService, systemConfigService)

	serverRepo := server.NewRepository(database, accessRuntime)
	sshKeyRepo := sshkey.NewRepository(database, encryptor)
	sshKeyService := sshkey.NewService(sshKeyRepo, encryptor)
	serverService := server.NewService(serverRepo, encryptor, geoipClient, sshKeyService)

	sshHostKeyService := sshhostkey.NewService(database, accessRuntime)

	sessionManager := ssh.NewSessionManager()

	monitorConnectionPool := monitor.NewConnectionPool(serverService, encryptor, sshHostKeyService.GetHostKeyPolicy())
	defer monitorConnectionPool.Close()

	contentService, err := content.New(database, runtimeInfo.DataDir)
	if err != nil {
		return fmt.Errorf("open content storage: %w", err)
	}
	defer contentService.Close()
	if err := contentService.Recover(context.Background()); err != nil {
		return fmt.Errorf("recover interrupted content: %w", err)
	}

	auditLogRepo := auditlog.NewRepository(database, contentService)
	auditLogService := auditlog.NewService(auditLogRepo)

	dashboardRepo := dashboard.NewRepository(database)
	dashboardService := dashboard.NewService(dashboardRepo)

	monitoringService := monitoring.NewService(serverService, encryptor, sshHostKeyService.GetHostKeyPolicy())

	scriptRepo := script.NewRepository(database)
	scriptService := script.NewService(scriptRepo, grantService, accessRuntime)

	completionService := completion.NewService(scriptService)

	batchTaskRepo := batchtask.NewRepository(database, contentService)
	batchTaskService := batchtask.NewService(batchTaskRepo, scriptService)
	realtimeHub := realtime.NewHub()
	jobQueueRepo := jobqueue.NewRepository(database, realtimeHub, contentService)
	instanceStarted := make(chan struct{})
	jobQueue := jobqueue.New(jobQueueRepo, jobqueue.Options{
		Restore:              jobScope(authService, grantService),
		StartGate:            instanceStarted,
		MaxConcurrency:       systemCfg.JobQueueMaxConcurrency,
		FallbackPollInterval: 2 * time.Second,
		LeaseDuration:        60 * time.Second,
	})
	batchTaskService.SetQueue(jobQueue)

	scheduledTaskRepo := scheduledtask.NewRepository(database)
	scheduledTaskService := scheduledtask.NewService(scheduledTaskRepo, scriptService)

	operationRecordRepo := operationrecord.NewRepository(database, contentService)
	operationRecordService := operationrecord.NewService(operationRecordRepo)
	if err := operationRecordService.EnsureCoverage(context.Background()); err != nil {
		return fmt.Errorf("initialize activity coverage: %w", err)
	}

	if err := operationRecordService.RecoverInterrupted(context.Background()); err != nil {
		return fmt.Errorf("recover interrupted activities: %w", err)
	}

	operationRecordService.SetPublisher(realtimeHub)
	taskCenterRepo := taskcenter.NewRepository(database, contentService)
	taskCenterService := taskcenter.NewService(taskCenterRepo, realtimeHub)
	recycleBinService := newRecycleBin(database, contentService)
	retentionService := newRetention(database, contentService, systemConfigService, recycleBinService, taskCenterService, operationRecordService)
	inboxNotificationRepo := inboxnotification.NewRepository(database)
	inboxNotificationService := inboxnotification.NewService(inboxNotificationRepo, authRepo, notificationConfigService, nil, realtimeHub)
	defer inboxNotificationService.Stop()

	taskExecutor := taskexecutor.NewExecutor(
		serverService,
		scriptService,
		scheduledTaskRepo,
		encryptor,
		10, // 最大并发数
		taskCenterService,
	)
	taskExecutor.SetHostKeyPolicy(sshHostKeyService.GetHostKeyPolicy())
	taskExecutor.SetQueue(jobQueue)
	if err := taskCenterService.RecoverInterrupted(context.Background()); err != nil {
		return fmt.Errorf("recover interrupted task outcomes: %w", err)
	}

	batchTaskService.SetExecutor(taskExecutor)
	batchTaskService.SetTaskCenter(taskCenterService)

	taskScheduler := taskscheduler.NewScheduler(database, scheduledTaskRepo, jobQueue, taskCenterService, authService.OwnerExecutionScope, contentService)

	scheduledTaskService.SetScheduler(taskScheduler)

	transferLimiter := sftp.NewTransferLimiter(systemCfg.TransferMaxConcurrency)
	runtimeCredentialStore := ssh.NewRuntimeCredentialStore()

	accessHandler := rest.NewAccessHandler(grantService, securityService)
	sftpPoolConfig := &sftp.PoolConfig{
		MaxIdleTime:            time.Duration(systemCfg.SFTPMaxIdleTimeSeconds) * time.Second,
		CleanupInterval:        time.Duration(systemCfg.SFTPCleanupIntervalSeconds) * time.Second,
		MaxLifeTime:            time.Duration(systemCfg.SFTPMaxLifeTimeMinutes) * time.Minute,
		ConnTimeout:            time.Duration(systemCfg.SFTPConnTimeoutSeconds) * time.Second,
		MaxSFTPSessionsPerConn: systemCfg.SFTPMaxSessionsPerConn,
	}
	sftpHandler := rest.NewSFTPHandler(serverService, serverRepo, encryptor, sshHostKeyService.GetHostKeyPolicy(), sftpPoolConfig, runtimeCredentialStore, operationRecordService)
	defer sftpHandler.Close()
	sftpHandler.SetTaskCenter(taskCenterService)
	sftpHandler.SetContentStore(contentService)
	taskCenterService.SetCanceler(taskcenter.CancelHandlerFunc(func(ctx context.Context, id uuid.UUID) error {
		run, err := taskCenterService.Get(ctx, id)
		if err != nil {
			return err
		}
		if run.SourceType == "sftp_delete" {
			return sftpHandler.CancelDeleteTask(ctx, id)
		}
		return taskExecutor.CancelTask(ctx, id)
	}))

	transferJobRepo := transferjob.NewRepository(database, realtimeHub, contentService)
	transferJobService := transferjob.NewService(
		transferJobRepo,
		sftpHandler.GetPool(),
		serverService,
		systemConfigService,
		transferjob.ServiceOptions{DataDir: runtimeInfo.DataDir, Limiter: transferLimiter},
	)
	defer stopWorker("transfers", transferJobService.Stop)
	defer stopWorker("task executor", taskExecutor.Stop)
	if err := ticketService.RegisterWorkResolver(auth.TicketTypeTransferArtifact, transferJobService.ArtifactRequirements); err != nil {
		return err
	}
	transferJobService.SetTaskCenter(taskCenterService)
	transferJobService.SetQueue(jobQueue)
	taskExecutor.SetTransferJobService(transferJobService)
	jobQueue.SetAccessRejectionHandler(func(ctx context.Context, job *jobqueue.Job, reason error) error {
		switch job.Kind {
		case taskexecutor.QueueJobKind, "batch.execute":
			// The queue transaction settles only TaskRuns still queued.
			return nil
		case "transfer.execute":
			return transferJobService.RejectQueueJob(ctx, job, reason)
		default:
			return access.ErrForbidden
		}
	})
	jobQueue.Register(taskexecutor.QueueJobKind, taskExecutor.HandleQueueJob)
	jobQueue.Register("batch.execute", batchTaskService.HandleQueueJob)
	jobQueue.Register("transfer.execute", transferJobService.HandleQueueJob)

	scheduledTaskHandler := rest.NewScheduledTaskHandler(scheduledTaskService)
	scheduledTaskHandler.SetTransferJobService(transferJobService)
	aiToolExecutor := aichat.NewToolExecutorService(serverService, sftpHandler.GetPool(), encryptor, sshHostKeyService.GetHostKeyPolicy())
	automationService, err := automation.NewService(aiToolExecutor, batchTaskService, taskCenterService, scriptService, operationRecordService)
	if err != nil {
		return fmt.Errorf("initialize automation tools: %w", err)
	}
	rdpGateway, err := rdp.NewGateway(cfg.Server.GuacdAddress, cfg.Server.GuacdTLS)
	if err != nil {
		return err
	}
	rdpService := rdp.NewService(database, serverService, accessRuntime)
	vncService := vnc.NewService(database, serverService, accessRuntime)

	aiRuntimeManager := aichat.NewRuntimeManager(aiConfigService, aiToolExecutor)
	defer stopWorker("AI runtime", aiRuntimeManager.Stop)
	recoveryCtx, recoveryCancel := context.WithTimeout(context.Background(), 30*time.Second)
	recoveryErr := runtime.RecoverInterrupted(recoveryCtx, database, contentService)
	recoveryCancel()
	if recoveryErr != nil {
		return fmt.Errorf("恢复 AI 执行记录失败: %w", recoveryErr)
	}
	aiRuntimeManager.SetSessionStore(runtime.NewGormSessionStore(database, contentService))
	chatConnectionService := chatbridge.NewService(database, encryptor, aiRuntimeManager, accessRuntime)
	aiRuntimeManager.SetInstructionsSource(chatConnectionService.SessionInstructions)
	aiRuntimeManager.SetCompactionSettings(func(ctx context.Context) (runtime.CompactionSettings, error) {
		config, err := systemConfigService.Get(ctx)
		if err != nil {
			return runtime.CompactionSettings{}, err
		}
		return runtime.CompactionSettings{Enabled: config.AICompactionEnabled, ContextWindow: config.AIContextWindow, ThresholdPercent: config.AICompactionThreshold, KeepTurns: config.AICompactionKeepTurns}, nil
	})
	dockerService := docker.NewService(monitorConnectionPool, taskCenterService, taskCenterRepo)
	defer stopWorker("Docker", dockerService.Stop)
	instanceHistory, err := newInstanceHistory(cfg, database, func(capture func() error) error {
		return transferJobService.SnapshotStorage(func() error { return contentService.WithExclusiveStorage(capture) })
	})
	if err != nil {
		return fmt.Errorf("initialize backup history: %w", err)
	}
	defer instanceHistory.Close()
	instanceBackupHandler := rest.NewInstanceBackupHandler(instanceHistory, cfg.Database.Driver == "sqlite" || os.Getenv("EASYSSH_RESTORE_DSN") != "")
	instanceBackupHandler.SetActivation(launcher)

	syncHandler := rest.NewSyncHandler(&datasync.Service{DB: database, Content: contentService, Encryptor: encryptor, WithSessionSync: aiRuntimeManager.WithSyncSession, InvalidateScript: func(id string) { accessRuntime.InvalidateScript(id, access.ErrResourceChanged) }, InvalidateConnection: func(owner, id uuid.UUID) {
		accessRuntime.RevalidateResource(id.String())
		runtimeCredentialStore.Invalidate(owner, id)
		sftpHandler.GetPool().InvalidateResource(owner, id)
		_ = monitorConnectionPool.ForceClose(owner.String(), id.String())
	}})

	visitor := accessHandler.Authenticate()
	guards := routes.Guards{
		Owner:      middleware.AuthMiddleware(authService, ticketService, securityService),
		Visitor:    visitor,
		Execution:  middleware.ExecutionAuth(authService, ticketService, securityService, visitor),
		Audit:      middleware.AuditLogMiddleware(auditLogService, nil),
		LoginLimit: middleware.LoginRateLimitMiddleware(securityService),
		TwoFALimit: middleware.TwoFARateLimitMiddleware(securityService),
		APILimit:   middleware.APIRateLimitMiddleware(securityService),
		Runtime:    accessRuntime,
	}
	handlers := routes.Handlers{
		SystemConfig:       rest.NewSystemConfigHandler(systemConfigService, jobQueue, transferLimiter, transferJobService),
		InstanceBackup:     instanceBackupHandler,
		Runtime:            rest.NewRuntimeHandler(runtimeInfo, pingDB),
		UpdateCheck:        rest.NewUpdateCheckHandler(runtimeInfo),
		Owner:              rest.NewOwnerHandler(authService, securityService),
		Grant:              rest.NewGrantHandler(grantService),
		Access:             accessHandler,
		AIConfig:           rest.NewAIConfigHandler(aiConfigService),
		SSHKey:             rest.NewSSHKeyHandler(sshKeyService),
		Avatar:             rest.NewAvatarHandler(),
		Server:             rest.NewServerHandler(serverService),
		ServerGroup:        rest.NewServerGroupHandler(server.NewGroupService(database)),
		SSH:                rest.NewSSHHandler(sessionManager),
		Terminal:           ws.NewTerminalHandler(serverService, serverRepo, sessionManager, encryptor, operationRecordService, sshHostKeyService, completionService, runtimeCredentialStore),
		Monitor:            ws.NewMonitorHandler(monitorConnectionPool, serverRepo),
		Monitoring:         rest.NewMonitoringHandler(monitoringService, authService),
		Ticket:             rest.NewTicketHandler(ticketService),
		Connection:         rest.NewConnectionHandler(accessRuntime),
		RDP:                rest.NewRDPHandler(rdpService, rdpGateway.Configured()),
		RDPWS:              ws.NewRDPHandler(rdpService, rdpGateway, operationRecordService),
		VNC:                rest.NewVNCHandler(vncService),
		VNCWS:              ws.NewVNCHandler(vncService, operationRecordService),
		Docker:             rest.NewDockerHandler(dockerService),
		SystemInfo:         rest.NewSystemInfoHandler(monitorConnectionPool),
		SFTP:               sftpHandler,
		SFTPAuthWS:         ws.NewSFTPAuthHandler(sftpHandler.GetPool(), serverService, sshHostKeyService),
		TransferJob:        rest.NewTransferJobHandler(transferJobService, transferLimiter),
		Content:            rest.NewContentHandler(contentService),
		AuditLog:           rest.NewAuditLogHandler(auditLogService),
		Dashboard:          rest.NewDashboardHandler(dashboardService),
		InboxNotification:  rest.NewInboxNotificationHandler(inboxNotificationService),
		Realtime:           rest.NewRealtimeHandler(realtimeHub),
		OperationRecord:    rest.NewOperationRecordHandler(operationRecordService),
		Script:             rest.NewScriptHandler(scriptService, batchTaskService),
		BatchTask:          rest.NewBatchTaskHandler(batchTaskService),
		ScheduledTask:      scheduledTaskHandler,
		TaskCenter:         rest.NewTaskCenterHandler(taskCenterService, scheduledTaskService),
		Security:           rest.NewSecurityHandler(securityService),
		Retention:          rest.NewRetentionHandler(systemConfigService, retentionService, recycleBinService),
		AIContext:          rest.NewAIContextHandler(systemConfigService),
		NotificationConfig: rest.NewNotificationConfigHandler(notificationConfigService),
		AIRuntimeConfig:    rest.NewAIRuntimeConfigHandler(aichat.NewConfigResolver(aiConfigService)),
		Automation:         rest.NewAutomationHandler(automationService, securityService, cfg.Server.WebDevPort),
		AISession:          rest.NewAISessionHandler(aiRuntimeManager),
		ChatConnection:     rest.NewChatConnectionHandler(chatConnectionService),
		Sync:               syncHandler,
	}
	r, err := newRouter(cfg, securityService, securityCfg.TrustedProxyList(), systemCfg.MaxFileUploadSize, handlers, guards)
	if err != nil {
		return err
	}

	ctx, stopSignals := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stopSignals()
	listener, err := net.Listen("tcp", fmt.Sprintf(":%d", cfg.Server.Port))
	if err != nil {
		return fmt.Errorf("listen: %w", err)
	}

	defer jobQueue.Stop()
	defer taskScheduler.Stop()
	defer retentionService.Stop()
	defer chatConnectionService.Stop()
	var grants sync.WaitGroup
	grantContext, cancelGrants := context.WithCancel(context.Background())
	defer grants.Wait()
	defer cancelGrants()

	prepare := func() error {
		if err := transferJobService.RecoverInterrupted(ctx); err != nil {
			return fmt.Errorf("recover transfer outcomes: %w", err)
		}
		if err := jobQueue.Start(context.Background()); err != nil {
			return fmt.Errorf("start job queue: %w", err)
		}
		if err := taskScheduler.Prepare(); err != nil {
			if launcher != nil {
				return fmt.Errorf("prepare task scheduler: %w", err)
			}
			log.Printf("Task scheduler disabled: %v", err)
		}
		return nil
	}
	activate := func() {
		close(instanceStarted)
		taskScheduler.Start()
		grants.Go(func() {
			if err := grantService.Run(grantContext); err != nil && grantContext.Err() == nil {
				log.Printf("grant session maintenance: %v", err)
			}
		})
		inboxNotificationService.Start(context.Background())
		chatConnectionService.Start(context.Background())
		retentionService.Start(context.Background())
		transferJobService.StartMaintenance(context.Background())
		log.Printf("EasySSH ready on %s (%s)", listener.Addr(), cfg.Server.Env)
	}
	return serveHTTP(ctx, listener, r, launcher, prepare, activate)
}
