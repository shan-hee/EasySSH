package main

import (
	"context"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/domain/auth"
	"github.com/easyssh/server/internal/domain/grant"
	"github.com/easyssh/server/internal/domain/notification"
	"github.com/easyssh/server/internal/domain/notificationconfig"
	"github.com/easyssh/server/internal/domain/security"
	"github.com/easyssh/server/internal/domain/systemconfig"
	"github.com/easyssh/server/internal/pkg/geoip"
	"github.com/easyssh/shared/protocol"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// Use the same security snapshot as the router. SMTP is read at delivery
// time so changes to mail settings take effect without restarting the server.
func configureLogin(database *gorm.DB, authService *auth.Service, authRepo auth.Repository, cfg *security.SecurityConfig,
	geoipClient *geoip.Client, notificationConfigService notificationconfig.Service, systemConfigService systemconfig.Service) {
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
	lockConfig := auth.AccountLockConfig{
		Enabled:                cfg.AccountLockEnabled,
		MaxIPFailAttempts:      cfg.MaxIPFailAttempts,
		IPLockDuration:         time.Duration(cfg.IPLockDurationMinutes) * time.Minute,
		MaxAccountFailAttempts: cfg.MaxAccountFailAttempts,
		AccountLockDuration:    time.Duration(cfg.AccountLockDurationMinutes) * time.Minute,
		FailCountWindow:        15 * time.Minute,
	}
	authService.SetAccountLockService(auth.NewAccountLockService(auth.NewLoginAttemptRepository(database), authRepo, lockConfig))
	authService.SetLoginDetectionService(auth.NewLoginDetectionService(
		auth.NewKnownLoginDeviceRepository(database), authRepo, geoipClient, currentLoginEmail,
	))
}

// Persisted jobs can belong to a scheduled owner without a live session.
// Interactive tickets must use the stricter session-scoped restoration path.
func jobScope(authService *auth.Service, grantService *grant.Service) func(context.Context, protocol.Actor) (access.Scope, error) {
	return func(ctx context.Context, actor protocol.Actor) (access.Scope, error) {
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
}
