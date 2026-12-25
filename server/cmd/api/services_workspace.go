package main

import (
	"context"
	"fmt"

	"github.com/easyssh/server/internal/domain/auditlog"
	"github.com/easyssh/server/internal/domain/completion"
	"github.com/easyssh/server/internal/domain/content"
	"github.com/easyssh/server/internal/domain/dashboard"
	"github.com/easyssh/server/internal/domain/monitor"
	"github.com/easyssh/server/internal/domain/monitoring"
	"github.com/easyssh/server/internal/domain/operationrecord"
	"github.com/easyssh/server/internal/domain/opscontext"
	"github.com/easyssh/server/internal/domain/script"
	"github.com/easyssh/server/internal/domain/server"
	"github.com/easyssh/server/internal/domain/ssh"
	"github.com/easyssh/server/internal/domain/sshhostkey"
	"github.com/easyssh/server/internal/domain/sshkey"
	"github.com/easyssh/server/internal/pkg/geoip"
	"github.com/easyssh/shared/secretcrypto"
	"gorm.io/gorm"
)

type workspaceServices struct {
	repository server.Repository
	keys       sshkey.Service
	servers    server.Service
	hostKeys   *sshhostkey.Service
	sessions   *ssh.SessionManager
	monitors   *monitor.ConnectionPool
	content    *content.Service
	audit      auditlog.Service
	dashboard  dashboard.Service
	monitoring monitoring.Service
	scripts    script.Service
	completion completion.Service
	activities operationrecord.Service
	opsContext *opscontext.Service
}

func (workspace *workspaceServices) open(ctx context.Context, database *gorm.DB, encryptor *crypto.Encryptor, dataDir string, geo *geoip.Client, identity *identityServices) error {
	var err error
	workspace.repository = server.NewRepository(database, identity.runtime)
	sshKeyRepo := sshkey.NewRepository(database, encryptor)
	workspace.keys = sshkey.NewService(sshKeyRepo, encryptor)
	workspace.servers = server.NewService(workspace.repository, encryptor, geo, workspace.keys)

	// SSH 主机密钥验证服务（TOFU安全模型）
	workspace.hostKeys = sshhostkey.NewService(database, identity.runtime)

	// SSH 会话管理器
	workspace.sessions = ssh.NewSessionManager()

	// 监控连接池（独立于终端会话）
	workspace.monitors = monitor.NewConnectionPool(workspace.servers, encryptor, workspace.hostKeys.GetHostKeyPolicy())
	workspace.content, err = content.New(database, dataDir)
	if err != nil {
		return fmt.Errorf("Open content storage: %w", err)
	}

	if err := workspace.content.Recover(ctx); err != nil {
		return fmt.Errorf("Recover interrupted content: %w", err)
	}
	// 审计日志服务
	auditLogRepo := auditlog.NewRepository(database, workspace.content)
	workspace.audit = auditlog.NewService(auditLogRepo)

	// 仪表盘聚合服务
	dashboardRepo := dashboard.NewRepository(database, geo)
	workspace.dashboard = dashboard.NewService(dashboardRepo)

	// 监控服务
	workspace.monitoring = monitoring.NewService(workspace.servers, encryptor, workspace.hostKeys.GetHostKeyPolicy())

	// 脚本服务
	scriptRepo := script.NewRepository(database)
	workspace.scripts = script.NewService(scriptRepo, identity.grants, identity.runtime)

	// 补全服务
	workspace.completion = completion.NewService(workspace.scripts)
	// 统一操作记录服务
	operationRecordRepo := operationrecord.NewRepository(database, workspace.content)
	workspace.activities = operationrecord.NewService(operationRecordRepo)
	workspace.opsContext = opscontext.NewService(database)
	if err := workspace.activities.EnsureCoverage(ctx); err != nil {
		return fmt.Errorf("initialize activity coverage: %w", err)
	}

	if err := workspace.activities.RecoverInterrupted(ctx); err != nil {
		return fmt.Errorf("recover interrupted activities: %w", err)
	}
	return nil
}
