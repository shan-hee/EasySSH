package main

import (
	"context"
	"fmt"
	"github.com/easyssh/shared/protocol"
	"log"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync/atomic"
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
	"github.com/easyssh/server/internal/domain/notification"
	"github.com/easyssh/server/internal/domain/notificationconfig"
	"github.com/easyssh/server/internal/domain/operationrecord"
	"github.com/easyssh/server/internal/domain/rdp"
	"github.com/easyssh/server/internal/domain/realtime"
	"github.com/easyssh/server/internal/domain/recyclebin"
	"github.com/easyssh/server/internal/domain/retention"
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
	"github.com/easyssh/server/internal/infra/db"
	"github.com/easyssh/server/internal/pkg/geoip"
	"github.com/easyssh/server/internal/platform"
	"github.com/easyssh/shared/instanceactivation"
	"github.com/easyssh/shared/instancebackup"
	"github.com/easyssh/shared/secretcrypto"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/joho/godotenv"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "maintenance" {
		if err := runMaintenance(os.Args[2:]); err != nil {
			log.Print(err)
			os.Exit(1)
		}
		return
	}

	// 加载根目录的 .env 文件
	if err := godotenv.Load("../.env"); err != nil {
		log.Printf("⚠️ Warning: .env file not found, using environment variables")
	}

	// 加载配置
	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("❌ Failed to load config: %v", err)
	}
	if handled, err := runInstanceLauncher(cfg); handled {
		if err != nil {
			log.Fatal(err)
		}
		return
	}
	launcher := instanceactivation.FromEnvironment()
	configureLogging(cfg.Server.Env)
	instanceLock, err := instancebackup.Lock(maintenanceDataDir(cfg))
	if err != nil {
		log.Fatal(err)
	}
	defer instanceLock.Close()

	// 设置 Gin 模式
	if cfg.Server.Env == "production" {
		gin.SetMode(gin.ReleaseMode)
	}

	runtimeInfo := platform.NewRuntimeInfo(platform.RuntimeOptions{
		DataDir: maintenanceDataDir(cfg),
		Version: readAppVersion(),
	})

	// Reserve one connection for the instance advisory lock.
	if cfg.Database.Driver != "sqlite" && cfg.Database.MaxOpenConns < 2 {
		cfg.Database.MaxOpenConns = 2
	}
	// 初始化数据库
	database, err := db.NewDB(&cfg.Database)
	if err != nil {
		log.Fatalf("❌ Failed to connect to database: %v", err)
	}
	defer db.Close(database)

	sqlDB, err := database.DB()
	if err != nil {
		log.Fatal(err)
	}
	releaseDatabase, err := instancebackup.DatabaseLock(context.Background(), sqlDB, cfg.Database.Driver)
	if err != nil {
		log.Fatal(err)
	}
	defer releaseDatabase()
	if err := startDatabase(cfg, database, launcher, migrationOptions{}); err != nil {
		log.Fatalf("Failed to initialize database: %v", err)
	}

	// 统一加密器（用于所有需要再次使用的敏感凭据）
	encryptor, err := crypto.NewEncryptor(cfg.Server.EncryptionKey)
	if err != nil {
		log.Fatalf("❌ Failed to create encryptor: %v", err)
	}
	if launcher != nil {
		if err := rest.VerifyStoredCredentials(context.Background(), database, encryptor); err != nil {
			log.Fatal(err)
		}
	}

	// 数据库中的系统设置承载业务与运行参数；根密钥和数据库连接仍由部署配置提供。
	systemConfigRepo := systemconfig.NewRepository(database)
	systemConfigService := systemconfig.NewService(systemConfigRepo)
	systemCfg, err := systemConfigService.Get(context.Background())
	if err != nil {
		log.Fatalf("❌ Failed to load system config: %v", err)
	}
	securityRepo := security.NewRepository(database)
	securityService := security.NewService(securityRepo)
	securityCfg, err := securityService.Get(context.Background())
	if err != nil {
		log.Fatalf("❌ Failed to load security config: %v", err)
	}

	geoipClient := geoip.NewClient()
	log.Println("🌍 GeoIP provider: ipwho.is")

	accessRuntime := access.NewRuntime()
	defer accessRuntime.Close()
	authRepo := auth.NewRepository(database)
	authService, err := auth.NewService(database, encryptor, accessRuntime)
	if err != nil {
		log.Fatal(err)
	}
	grantService := grant.NewService(database, grant.NewResourceCatalog(encryptor), accessRuntime, encryptor)
	restoreExecution := func(ctx context.Context, actor protocol.Actor) (access.Scope, error) {
		switch actor.Kind {
		case protocol.Visitor:
			return grantService.Restore(ctx, actor)
		case protocol.Owner:
			if actor.SessionID == "" {
				ownerID, err := uuid.Parse(actor.ID)
				if err != nil || !actor.Valid() {
					return access.Scope{}, access.ErrForbidden
				}
				return authService.OwnerExecutionScope(ctx, ownerID)
			}
			return authService.Restore(ctx, actor)
		default:
			return access.Scope{}, access.ErrForbidden
		}
	}
	ticketService := auth.NewTicketService(database, auth.TicketConfig{TTL: 30 * time.Second}, accessRuntime, func(ctx context.Context, actor protocol.Actor) (access.Scope, error) {
		if actor.Kind == protocol.Visitor {
			return grantService.Restore(ctx, actor)
		}
		return authService.Restore(ctx, actor)
	})
	grantContext, cancelGrants := context.WithCancel(context.Background())
	defer cancelGrants()
	go func() {
		if err := grantService.Run(grantContext); err != nil && grantContext.Err() == nil {
			log.Printf("grant session maintenance: %v", err)
		}
	}()

	// 通知配置服务
	notificationConfigRepo := notificationconfig.NewRepository(database)
	notificationConfigService := notificationconfig.NewService(notificationConfigRepo, encryptor)

	// AI配置服务
	aiConfigRepo := aiconfig.NewRepository(database, encryptor)
	aiConfigService := aiconfig.NewService(aiConfigRepo, encryptor)

	log.Println("✅ New configuration services initialized")

	// 登录提醒在每次发送前读取 SMTP，启用/修改/关闭无需重启。
	currentLoginEmail := func(ctx context.Context) (auth.EmailService, error) {
		config, err := notificationConfigService.GetSMTPConfig(ctx)
		if err != nil {
			return nil, err
		}
		if !config.Enabled {
			return nil, nil
		}
		sysConfig, err := systemConfigService.Get(ctx)
		if err != nil {
			return nil, err
		}
		systemName := "EasySSH"
		if sysConfig != nil && sysConfig.SystemName != "" {
			systemName = sysConfig.SystemName
		}
		return notification.NewEmailService(&notification.EmailConfig{
			SMTPHost: config.Host, SMTPPort: config.Port, SMTPUsername: config.Username, SMTPPassword: config.Password,
			FromEmail: config.FromEmail, FromName: config.FromName, UseTLS: config.UseTLS,
			SystemName: systemName, CurrentYear: time.Now().Year(),
		})
	}

	// 账户锁定服务（进程内短期计数 + 数据库账户锁定状态）
	lockConfig := auth.DefaultAccountLockConfig
	if securityConfig, err := securityService.GetAccountLockConfig(context.Background()); err == nil {
		lockConfig = auth.AccountLockConfig{
			Enabled:                securityConfig.Enabled,
			MaxIPFailAttempts:      securityConfig.MaxIPFailAttempts,
			IPLockDuration:         time.Duration(securityConfig.IPLockDurationMinutes) * time.Minute,
			MaxAccountFailAttempts: securityConfig.MaxAccountFailAttempts,
			AccountLockDuration:    time.Duration(securityConfig.AccountLockDurationMinutes) * time.Minute,
			FailCountWindow:        15 * time.Minute, // 默认 15 分钟窗口
		}
	}
	loginAttemptRepo := auth.NewLoginAttemptRepository(database)
	accountLockService := auth.NewAccountLockService(
		loginAttemptRepo,
		authRepo,
		lockConfig,
	)
	log.Println("✅ Account lock service initialized")

	authService.SetAccountLockService(accountLockService)

	// 登录检测服务（需要数据库）
	knownLoginDeviceRepo := auth.NewKnownLoginDeviceRepository(database)
	loginDetectionService := auth.NewLoginDetectionService(knownLoginDeviceRepo, authRepo, geoipClient, currentLoginEmail)
	log.Println("✅ Login detection service initialized")

	authService.SetLoginDetectionService(loginDetectionService)

	serverRepo := server.NewRepository(database, accessRuntime)
	sshKeyRepo := sshkey.NewRepository(database, encryptor)
	sshKeyService := sshkey.NewService(sshKeyRepo, encryptor)
	serverService := server.NewService(serverRepo, encryptor, geoipClient, sshKeyService)

	// SSH 主机密钥验证服务（TOFU安全模型）
	sshHostKeyService := sshhostkey.NewService(database, accessRuntime)

	// SSH 会话管理器
	sessionManager := ssh.NewSessionManager()

	// 监控连接池（独立于终端会话）
	monitorConnectionPool := monitor.NewConnectionPool(serverService, encryptor, sshHostKeyService.GetHostKeyPolicy())
	defer monitorConnectionPool.Close() // 程序退出时关闭连接池

	contentService, err := content.New(database, runtimeInfo.DataDir)
	if err != nil {
		log.Fatalf("Open content storage: %v", err)
	}
	defer contentService.Close()
	if err := contentService.Recover(context.Background()); err != nil {
		log.Fatalf("Recover interrupted content: %v", err)
	}

	// 审计日志服务
	auditLogRepo := auditlog.NewRepository(database, contentService)
	auditLogService := auditlog.NewService(auditLogRepo)

	// 仪表盘聚合服务
	dashboardRepo := dashboard.NewRepository(database)
	dashboardService := dashboard.NewService(dashboardRepo)

	// 监控服务
	monitoringService := monitoring.NewService(serverService, encryptor, sshHostKeyService.GetHostKeyPolicy())

	// 脚本服务
	scriptRepo := script.NewRepository(database)
	scriptService := script.NewService(scriptRepo, grantService, accessRuntime)

	// 补全服务
	completionService := completion.NewService(scriptService)

	// 批量任务服务
	batchTaskRepo := batchtask.NewRepository(database, contentService)
	batchTaskService := batchtask.NewService(batchTaskRepo, scriptService)
	realtimeHub := realtime.NewHub()
	jobQueueRepo := jobqueue.NewRepository(database, realtimeHub, contentService)
	instanceStarted := make(chan struct{})
	jobQueue := jobqueue.New(jobQueueRepo, jobqueue.Options{
		Restore:              restoreExecution,
		StartGate:            instanceStarted,
		MaxConcurrency:       systemCfg.JobQueueMaxConcurrency,
		FallbackPollInterval: 2 * time.Second,
		LeaseDuration:        60 * time.Second,
	})
	batchTaskService.SetQueue(jobQueue)

	// 定时任务服务
	scheduledTaskRepo := scheduledtask.NewRepository(database)
	scheduledTaskService := scheduledtask.NewService(scheduledTaskRepo, scriptService)

	// 统一操作记录服务
	operationRecordRepo := operationrecord.NewRepository(database, contentService)
	operationRecordService := operationrecord.NewService(operationRecordRepo)
	if err := operationRecordService.EnsureCoverage(context.Background()); err != nil {
		log.Fatalf("initialize activity coverage: %v", err)
	}

	if err := operationRecordService.RecoverInterrupted(context.Background()); err != nil {
		log.Fatalf("recover interrupted activities: %v", err)
	}

	// 统一任务运行中心与站内通知
	operationRecordService.SetPublisher(realtimeHub)
	taskCenterRepo := taskcenter.NewRepository(database, contentService)
	taskCenterService := taskcenter.NewService(taskCenterRepo, realtimeHub)
	recycleBinService := &recyclebin.Service{DB: database, Restorers: map[string]recyclebin.Restorer{
		recyclebin.KindServer:    server.RestoreArchived,
		recyclebin.KindScript:    script.RestoreArchived,
		recyclebin.KindAISession: (&datasync.Service{Content: contentService}).RestoreSession,
	}, Wrap: func(kind string, run func() error) error {
		// Conversation bodies are files; writing them excludes backup and cleanup.
		if kind == recyclebin.KindAISession {
			return contentService.WithStorage(run)
		}
		return run()
	}}
	// The only place that deletes finished records by age.
	retentionService := &retention.Service{
		Policy: func(ctx context.Context) (retention.Policy, error) {
			current, err := systemConfigService.Get(ctx)
			if err != nil {
				return retention.Policy{}, err
			}
			return retention.Policy{TaskDays: current.TaskRetentionDays, LogDays: current.LogRetentionDays, DeletedDays: current.DeletedRetentionDays}, nil
		},
		Deleted: func(ctx context.Context, before time.Time) (int64, error) {
			n, err := recycleBinService.Purge(ctx, before)
			if err != nil {
				return n, err
			}
			return n, contentService.WithExclusiveStorage(func() error {
				return datasync.PruneSessionHistory(database.WithContext(ctx), before)
			})
		},
		Tasks: func(ctx context.Context, before time.Time) (int64, error) {
			result, err := taskCenterService.CleanupBefore(ctx, before)
			if err != nil {
				return 0, err
			}
			return result.DeletedCount, nil
		},
		Logs: func(ctx context.Context, before time.Time) (int64, error) {
			return operationRecordService.DeleteOld(ctx, before, "")
		},
		Content: contentService.Cleanup,
	}
	inboxNotificationRepo := inboxnotification.NewRepository(database)
	inboxNotificationService := inboxnotification.NewService(inboxNotificationRepo, authRepo, notificationConfigService, nil, realtimeHub)

	// 任务执行引擎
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
		log.Fatalf("Failed to recover interrupted task outcomes: %v", err)
	}

	// 注入执行器到批量任务服务
	batchTaskService.SetExecutor(taskExecutor)
	batchTaskService.SetTaskCenter(taskCenterService)

	// 任务调度器
	taskScheduler := taskscheduler.NewScheduler(database, scheduledTaskRepo, jobQueue, taskCenterService, authService.OwnerExecutionScope, contentService)

	// 注入调度器到定时任务服务
	scheduledTaskService.SetScheduler(taskScheduler)

	// 共享传输并发限制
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
	if err := ticketService.RegisterWorkResolver(auth.TicketTypeTransferArtifact, transferJobService.ArtifactRequirements); err != nil {
		log.Fatal(err)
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
	// AI 工具执行器和会话运行时
	aiToolExecutor := aichat.NewToolExecutorService(serverService, sftpHandler.GetPool(), encryptor, sshHostKeyService.GetHostKeyPolicy())
	automationService, err := automation.NewService(aiToolExecutor, batchTaskService, taskCenterService, scriptService, operationRecordService)
	if err != nil {
		log.Fatalf("Initialize automation tools: %v", err)
	}
	rdpGateway, err := rdp.NewGateway(cfg.Server.GuacdAddress, cfg.Server.GuacdTLS)
	if err != nil {
		log.Fatal(err)
	}
	rdpService := rdp.NewService(database, serverService, accessRuntime)
	vncService := vnc.NewService(database, serverService, accessRuntime)

	aiRuntimeManager := aichat.NewRuntimeManager(aiConfigService, aiToolExecutor)
	recoveryCtx, recoveryCancel := context.WithTimeout(context.Background(), 30*time.Second)
	recoveryErr := runtime.RecoverInterrupted(recoveryCtx, database, contentService)
	recoveryCancel()
	if recoveryErr != nil {
		log.Fatalf("恢复 AI 执行记录失败: %v", recoveryErr)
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
	// Docker 处理器（复用监控连接池）
	dockerService := docker.NewService(monitorConnectionPool, taskCenterService, taskCenterRepo)
	instanceHistory, err := newInstanceHistory(cfg, database, func(capture func() error) error {
		return transferJobService.SnapshotStorage(func() error { return contentService.WithExclusiveStorage(capture) })
	})
	if err != nil {
		log.Fatalf("Failed to initialize backup history: %v", err)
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
		Runtime:            rest.NewRuntimeHandler(runtimeInfo, sqlDB.PingContext),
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
		log.Fatal(err)
	}

	// 创建 HTTP 服务器
	addr := fmt.Sprintf(":%d", cfg.Server.Port)
	var httpReady atomic.Bool
	srv := &http.Server{
		Addr: addr,
		Handler: http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
			if !httpReady.Load() {
				http.Error(w, "instance startup is in progress", http.StatusServiceUnavailable)
				return
			}
			r.ServeHTTP(w, request)
		}),
		ReadTimeout:  60 * time.Second,  // 读取请求超时
		WriteTimeout: 300 * time.Second, // 写入响应超时（5分钟，用于长时间操作如删除大目录）
		IdleTimeout:  120 * time.Second, // 空闲连接超时
	}

	// Bind and verify the selected instance before the launcher commits activation.
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		log.Fatalf("Failed to listen: %v", err)
	}
	defer listener.Close()
	// Prepare the queue and scheduler while execution is gated. Failures here
	// still belong to candidate startup and trigger launcher rollback.
	if err := transferJobService.RecoverInterrupted(context.Background()); err != nil {
		log.Fatalf("Failed to recover transfer outcomes: %v", err)
	}
	if err := jobQueue.Start(context.Background()); err != nil {
		log.Fatalf("Failed to start database job queue: %v", err)
	}
	if err := taskScheduler.Start(); err != nil {
		if launcher != nil {
			log.Fatal(err)
		}
		log.Printf("Warning: Failed to start task scheduler: %v", err)
	}
	if err := launcher.Ready(context.Background()); err != nil {
		log.Fatal(err)
	}
	accepting := &instanceactivation.Listening{Listener: listener, Accepting: make(chan struct{})}
	// 启动服务器（在 goroutine 中）
	go func() {
		log.Printf("🚀 Server starting on http://localhost%s", addr)
		log.Printf("📝 Environment: %s", cfg.Server.Env)
		log.Printf("🔗 Health check: http://localhost%s/api/v1/health", addr)

		if err := srv.Serve(accepting); err != nil && err != http.ErrServerClosed {
			log.Fatalf("❌ Failed to start server: %v", err)
		}
	}()
	<-accepting.Accepting
	if err := launcher.Serving(context.Background()); err != nil {
		log.Fatal(err)
	}
	// Do not dispatch restored work or accept requests before the durable commit.
	close(instanceStarted)
	inboxNotificationService.Start(context.Background())
	chatConnectionService.Start(context.Background())
	retentionService.Start(context.Background())
	transferJobService.StartMaintenance(context.Background())
	httpReady.Store(true)

	// 优雅关闭
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	defer signal.Stop(quit)
	launcherContext, cancelLauncher := context.WithCancel(context.Background())
	defer cancelLauncher()
	select {
	case <-quit:
	case <-launcher.Shutdown(launcherContext):
	}

	log.Println("🛑 Shutting down server...")
	httpReady.Store(false)
	instanceHistory.Cancel()
	chatConnectionService.Stop()

	aiStopContext, cancelAIStop := context.WithTimeout(context.Background(), 30*time.Second)
	if err := aiRuntimeManager.Stop(aiStopContext); err != nil {
		log.Printf("⚠️ AI shutdown incomplete; results may still await persistence: %v", err)
	} else {
		log.Println("✅ AI runtime stopped and conversation results saved")
	}
	cancelAIStop()

	retentionService.Stop()
	log.Println("✅ Retention worker stopped")

	// 停止任务调度器
	taskScheduler.Stop()
	log.Println("✅ Task scheduler stopped")

	jobQueue.Stop()
	log.Println("✅ Database job queue stopped")

	executorStopContext, cancelExecutorStop := context.WithTimeout(context.Background(), 30*time.Second)
	if err := taskExecutor.Stop(executorStopContext); err != nil {
		log.Printf("⚠️ Task executor shutdown incomplete; outcomes may await persistence: %v", err)
	} else {
		log.Println("✅ Task executor stopped and observed outcomes saved")
	}
	cancelExecutorStop()

	transferStopContext, cancelTransferStop := context.WithTimeout(context.Background(), 30*time.Second)
	if err := transferJobService.Stop(transferStopContext); err != nil {
		log.Printf("⚠️ Transfer shutdown incomplete; outcomes may await persistence: %v", err)
	} else {
		log.Println("✅ Transfer job service stopped and outcomes saved")
	}
	cancelTransferStop()

	dockerStopContext, cancelDockerStop := context.WithTimeout(context.Background(), 30*time.Second)
	if err := dockerService.Stop(dockerStopContext); err != nil {
		log.Printf("⚠️ Docker shutdown incomplete: %v", err)
	}
	cancelDockerStop()
	inboxNotificationService.Stop()
	log.Println("✅ Notification delivery worker stopped")

	// 关闭 SFTP 连接池
	if sftpHandler != nil {
		sftpHandler.Close()
		log.Println("✅ SFTP connection pool closed")
	}

	// 关闭监控/SSH 连接池
	if monitorConnectionPool != nil {
		monitorConnectionPool.Close()
		log.Println("✅ Monitor connection pool closed")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if err := srv.Shutdown(ctx); err != nil {
		log.Fatal("❌ Server forced to shutdown:", err)
	}

	log.Println("✅ Server exited properly")
}

func configureLogging(environment string) {
	level := slog.LevelInfo
	if environment == "development" {
		level = slog.LevelDebug
	}

	options := &slog.HandlerOptions{Level: level}
	var handler slog.Handler = slog.NewTextHandler(os.Stdout, options)
	if environment == "production" {
		handler = slog.NewJSONHandler(os.Stdout, options)
	}
	slog.SetDefault(slog.New(handler))
	slog.SetLogLoggerLevel(level)
}

// appVersion is injected at build time from the vX.Y.Z tag: -ldflags "-X main.appVersion=...".
var appVersion string

func readAppVersion() string {
	if version := strings.TrimPrefix(appVersion, "v"); version != "" {
		return version
	}
	return "dev"
}
