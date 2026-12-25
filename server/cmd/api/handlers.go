package main

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/server/internal/api/rest"
	"github.com/easyssh/server/internal/api/routes"
	"github.com/easyssh/server/internal/api/staticfiles"
	"github.com/easyssh/server/internal/api/ws"
	"github.com/easyssh/server/internal/domain/aichat"
	"github.com/easyssh/server/internal/domain/datasync"
	"github.com/easyssh/server/internal/domain/rdp"
	"github.com/easyssh/server/internal/domain/server"
	"github.com/easyssh/server/internal/domain/vnc"
	"github.com/easyssh/server/internal/infra/db"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

func (app *application) mountHandlers() error {
	h := &app.handlers
	identity, settings, workspace := &app.identity, &app.settings, &app.workspace
	tasks, files, assistant := &app.tasks, &app.files, &app.assistant
	h.Health = app.health
	h.SFTP = files.sftp
	h.Content = rest.NewContentHandler(workspace.content)
	h.Owner = rest.NewOwnerHandler(identity.owner, settings.security)
	h.Grant = rest.NewGrantHandler(identity.grants)
	h.Access = rest.NewAccessHandler(identity.grants, settings.security)
	h.Server = rest.NewServerHandler(workspace.servers)
	h.ServerGroup = rest.NewServerGroupHandler(server.NewGroupService(app.db))
	h.SSH = rest.NewSSHHandler(workspace.sessions)
	h.SFTPAuthWS = ws.NewSFTPAuthHandler(files.sftp.GetPool(), workspace.servers, workspace.hostKeys)
	h.Terminal = ws.NewTerminalHandler(workspace.servers, workspace.repository, workspace.sessions, app.cipher, workspace.activities, workspace.hostKeys, workspace.completion, files.credentials, tasks.opsContext)
	h.Monitor = ws.NewMonitorHandler(workspace.monitors, workspace.repository)
	h.AuditLog = rest.NewAuditLogHandler(workspace.audit)
	h.Dashboard = rest.NewDashboardHandler(workspace.dashboard)
	h.Monitoring = rest.NewMonitoringHandler(workspace.monitoring, identity.owner)
	h.Ticket = rest.NewTicketHandler(identity.tickets)
	h.Connection = rest.NewConnectionHandler(identity.runtime)
	h.Script = rest.NewScriptHandler(workspace.scripts, tasks.batches)
	h.BatchTask = rest.NewBatchTaskHandler(tasks.batches)
	h.ScheduledTask = rest.NewScheduledTaskHandler(tasks.scheduled)
	h.ScheduledTask.SetTransferJobService(files.transfers)
	h.TransferJob = rest.NewTransferJobHandler(files.transfers, files.limiter)
	h.TaskCenter = rest.NewTaskCenterHandler(tasks.center, tasks.scheduled)
	h.InboxNotification = rest.NewInboxNotificationHandler(tasks.inbox)
	h.Realtime = rest.NewRealtimeHandler(tasks.events)
	h.OperationRecord = rest.NewOperationRecordHandler(workspace.activities)
	h.OpsContext = rest.NewOpsContextHandler(workspace.opsContext, tasks.opsContext)
	// 新的配置处理器
	h.Security = rest.NewSecurityHandler(settings.security)
	h.SystemConfig = rest.NewSystemConfigHandler(settings.system, tasks.queue, files.limiter, files.transfers)
	h.Retention = rest.NewRetentionHandler(settings.system, tasks.retention, tasks.recycleBin)
	h.LocalData = rest.NewLocalDataHandler(tasks.localData)
	h.AIContext = rest.NewAIContextHandler(settings.system)
	h.NotificationConfig = rest.NewNotificationConfigHandler(settings.notifications)
	h.AIConfig = rest.NewAIConfigHandler(settings.ai)
	h.AIRuntimeConfig = rest.NewAIRuntimeConfigHandler(aichat.NewConfigResolver(settings.ai))
	h.Automation = rest.NewAutomationHandler(assistant.automation, settings.security, app.config.Server.WebDevPort)
	rdpGateway, err := rdp.NewGateway(app.config.Server.GuacdAddress, app.config.Server.GuacdTLS)
	if err != nil {
		return err
	}
	rdpService := rdp.NewService(app.db, workspace.servers, identity.runtime)
	h.RDP = rest.NewRDPHandler(rdpService, rdpGateway.Configured())
	h.RDPWS = ws.NewRDPHandler(rdpService, rdpGateway, workspace.activities)
	vncService := vnc.NewService(app.db, workspace.servers, identity.runtime)
	h.VNC = rest.NewVNCHandler(vncService)
	h.VNCWS = ws.NewVNCHandler(vncService, workspace.activities)
	h.AISession = rest.NewAISessionHandler(assistant.runtime)
	h.ChatConnection = rest.NewChatConnectionHandler(assistant.bridge)
	h.Docker = rest.NewDockerHandler(tasks.docker)
	h.SystemInfo = rest.NewSystemInfoHandler(workspace.monitors)
	// 其他处理器
	h.SSHKey = rest.NewSSHKeyHandler(workspace.keys)
	h.Avatar = rest.NewAvatarHandler()
	h.InstanceBackup = rest.NewInstanceBackupHandler(app.history, app.config.Database.Driver == "sqlite" || os.Getenv("EASYSSH_RESTORE_DSN") != "")
	h.InstanceBackup.SetActivation(app.launcher)
	h.Sync = rest.NewSyncHandler(&datasync.Service{DB: app.db, Content: workspace.content, Encryptor: app.cipher, WithSessionSync: assistant.runtime.WithSyncSession, InvalidateScript: func(id string) { identity.runtime.InvalidateScript(id, access.ErrResourceChanged) }, InvalidateConnection: func(owner, id uuid.UUID) {
		identity.runtime.RevalidateResource(id.String())
		files.credentials.Invalidate(owner, id)
		files.sftp.GetPool().InvalidateResource(owner, id)
		_ = workspace.monitors.ForceClose(owner.String(), id.String())
	}})
	h.Runtime = rest.NewRuntimeHandler(app.info)
	h.UpdateCheck = rest.NewUpdateCheckHandler(app.info)
	return nil
}

func (app *application) health(c *gin.Context) {
	// 检查数据库连接
	dbStatus := "ok"
	dbCtx, cancel := context.WithTimeout(c.Request.Context(), 500*time.Millisecond)
	defer cancel()
	if err := db.HealthCheckContext(dbCtx, app.db); err != nil {
		dbStatus = "error: " + err.Error()
	}

	c.JSON(http.StatusOK, gin.H{
		"status":  "ok",
		"service": "easyssh-api",
		"version": app.info.Version,
		"dependencies": gin.H{
			"database": dbStatus,
		},
	})
}

func (app *application) router() (*gin.Engine, error) {
	r := gin.New()
	settings := &app.settings
	if err := r.SetTrustedProxies(settings.policy.TrustedProxyList()); err != nil {
		return nil, fmt.Errorf("configure trusted proxies: %w", err)
	}
	r.MaxMultipartMemory = int64(settings.initial.MaxFileUploadSize) << 20
	// 全局中间件
	r.Use(middleware.Recovery())  // 错误恢复
	r.Use(middleware.Logger())    // 日志记录
	r.Use(middleware.RequestID()) // 请求 ID

	r.Use(middleware.SecurityConfigCache(settings.security))                 // 请求级安全配置快照
	r.Use(middleware.SecurityHeaders(app.config.Server.Env != "production")) // 安全响应头
	r.Use(middleware.CORS(app.config, settings.security))                    // 跨域（支持动态配置）
	r.Use(middleware.OptionalIPWhitelistMiddleware(settings.security))       // IP 访问控制验证（可选）
	v1 := routes.Register(r, app.handlers, routes.Guards{
		Owner: app.identity.owner, Tickets: app.identity.tickets, Security: settings.security,
		Runtime: app.identity.runtime, Audit: app.workspace.audit,
	})
	staticfiles.Mount(r, "./static")
	if err := v1.Audit(r.Routes()); err != nil {
		return nil, err
	}
	return r, nil
}
