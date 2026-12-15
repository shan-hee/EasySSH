package main

import (
	"context"
	"fmt"
	"log"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/domain/aiconfig"
	"github.com/easyssh/server/internal/domain/auth"
	"github.com/easyssh/server/internal/domain/grant"
	"github.com/easyssh/server/internal/domain/notification"
	"github.com/easyssh/server/internal/domain/notificationconfig"
	"github.com/easyssh/server/internal/domain/security"
	"github.com/easyssh/server/internal/domain/systemconfig"
	"github.com/easyssh/server/internal/pkg/geoip"
	"github.com/easyssh/shared/protocol"
	"github.com/easyssh/shared/secretcrypto"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

type configuration struct {
	system        systemconfig.Service
	initial       *systemconfig.SystemConfig
	security      security.Service
	policy        *security.SecurityConfig
	notifications notificationconfig.Service
	ai            aiconfig.Service
}

func (settings *configuration) load(ctx context.Context, database *gorm.DB, encryptor *crypto.Encryptor) error {
	var err error
	// 数据库中的系统设置承载业务与运行参数；根密钥和数据库连接仍由部署配置提供。
	systemConfigRepo := systemconfig.NewRepository(database)
	settings.system = systemconfig.NewService(systemConfigRepo)
	settings.initial, err = settings.system.Get(ctx)
	if err != nil {
		return fmt.Errorf("❌ Failed to load system config: %w", err)
	}
	securityRepo := security.NewRepository(database)
	settings.security = security.NewService(securityRepo)
	settings.policy, err = settings.security.Get(ctx)
	if err != nil {
		return fmt.Errorf("❌ Failed to load security config: %w", err)
	}
	// 通知配置服务
	notificationConfigRepo := notificationconfig.NewRepository(database)
	settings.notifications = notificationconfig.NewService(notificationConfigRepo, encryptor)

	// AI配置服务
	aiConfigRepo := aiconfig.NewRepository(database, encryptor)
	settings.ai = aiconfig.NewService(aiConfigRepo, encryptor)
	return nil
}

type identityServices struct {
	runtime *access.Runtime
	owners  auth.Repository
	owner   *auth.Service
	grants  *grant.Service
	tickets auth.TicketService
}

func (identity *identityServices) configure(ctx context.Context, database *gorm.DB, encryptor *crypto.Encryptor, geo *geoip.Client, settings *configuration) error {
	var err error
	identity.runtime = access.NewRuntime()

	identity.owners = auth.NewRepository(database)
	identity.owner, err = auth.NewService(database, encryptor, identity.runtime)
	if err != nil {
		return err
	}
	identity.grants = grant.NewService(database, grant.NewResourceCatalog(encryptor), identity.runtime, encryptor)
	identity.tickets = auth.NewTicketService(database, auth.TicketConfig{TTL: 30 * time.Second}, identity.runtime, func(ctx context.Context, actor protocol.Actor) (access.Scope, error) {
		if actor.Kind == protocol.Visitor {
			return identity.grants.Restore(ctx, actor)
		}
		return identity.owner.Restore(ctx, actor)
	})
	// 账户锁定服务（进程内短期计数 + 数据库账户锁定状态）
	lockConfig := auth.DefaultAccountLockConfig
	if securityConfig, err := settings.security.GetAccountLockConfig(ctx); err == nil {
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
		identity.owners,
		lockConfig,
	)
	log.Println("✅ Account lock service initialized")

	identity.owner.SetAccountLockService(accountLockService)

	// 登录检测服务（需要数据库）
	knownLoginDeviceRepo := auth.NewKnownLoginDeviceRepository(database)
	loginDetectionService := auth.NewLoginDetectionService(knownLoginDeviceRepo, identity.owners, geo, settings.loginEmail)
	log.Println("✅ Login detection service initialized")

	identity.owner.SetLoginDetectionService(loginDetectionService)
	return nil
}

// Restoring queued execution allows an owner without a login session. Ticket
// redemption intentionally keeps the stricter session check above.
func (identity *identityServices) restoreExecution(ctx context.Context, actor protocol.Actor) (access.Scope, error) {
	switch actor.Kind {
	case protocol.Visitor:
		return identity.grants.Restore(ctx, actor)
	case protocol.Owner:
		if actor.SessionID == "" {
			ownerID, err := uuid.Parse(actor.ID)
			if err != nil || !actor.Valid() {
				return access.Scope{}, access.ErrForbidden
			}
			return identity.owner.OwnerExecutionScope(ctx, ownerID)
		}
		return identity.owner.Restore(ctx, actor)
	default:
		return access.Scope{}, access.ErrForbidden
	}
}

func (settings *configuration) loginEmail(ctx context.Context) (auth.EmailService, error) {
	config, err := settings.notifications.GetSMTPConfig(ctx)
	if err != nil {
		return nil, err
	}
	if !config.Enabled {
		return nil, nil
	}
	sysConfig, err := settings.system.Get(ctx)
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
