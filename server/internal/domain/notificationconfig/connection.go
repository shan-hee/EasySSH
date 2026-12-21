package notificationconfig

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/easyssh/server/internal/domain/notification"
	"github.com/easyssh/server/internal/pkg/mailclient"
	"github.com/easyssh/shared/protocol"
)

func (cfg SMTPConfig) clientConfig() mailclient.Config {
	return mailclient.Config{Host: cfg.Host, Port: cfg.Port, Username: cfg.Username, Password: cfg.Password, UseTLS: cfg.UseTLS}
}

func (cfg SMTPConfig) NewEmailService(systemName string) (*notification.EmailService, error) {
	return notification.NewEmailService(notification.EmailConfig{
		SMTP: cfg.clientConfig(), FromEmail: cfg.FromEmail, FromName: cfg.FromName, SystemName: systemName,
	})
}

func (cfg WebhookConfig) NewSender() (notification.WebhookService, error) {
	return notification.NewWebhookService(&notification.WebhookConfig{
		URL: cfg.URL, Secret: cfg.Secret, Method: strings.ToUpper(cfg.Method),
	})
}

func (s *service) TestSMTPConnection(ctx context.Context, input *protocol.SMTPConfigUpdate) error {
	if input == nil {
		return ErrInvalidConfig
	}
	current, err := s.GetSMTPConfig(ctx)
	if err != nil {
		return err
	}
	config := mergeSMTPConfig(*current, input)
	if !config.Enabled {
		return fmt.Errorf("%w: SMTP is disabled", ErrInvalidConfig)
	}
	if err := validateSMTPConfig(&config); err != nil {
		return fmt.Errorf("%w: %s", ErrInvalidConfig, err)
	}
	client, err := mailclient.New(config.clientConfig())
	if err != nil {
		return notificationTestError(err)
	}
	if err := client.DialWithContext(ctx); err != nil {
		return notificationTestError(err)
	}
	return notificationTestError(client.Close())
}

func (s *service) TestWebhookConnection(ctx context.Context, input *protocol.WebhookConfigUpdate) error {
	if input == nil {
		return ErrInvalidConfig
	}
	current, err := s.GetWebhookConfig(ctx)
	if err != nil {
		return err
	}
	config := mergeWebhookConfig(*current, input)
	if !config.Enabled {
		return fmt.Errorf("%w: Webhook is disabled", ErrInvalidConfig)
	}
	if err := validateWebhookConfig(&config); err != nil {
		return fmt.Errorf("%w: %s", ErrInvalidConfig, err)
	}
	sender, err := config.NewSender()
	if err != nil {
		return notificationTestError(err)
	}
	return notificationTestError(sender.SendNotification(ctx, "test", map[string]interface{}{"message": "EasySSH notification test", "source": "EasySSH"}))
}

func (s *service) TestDingTalkConnection(ctx context.Context, input *protocol.DingTalkConfigUpdate) error {
	if input == nil {
		return ErrInvalidConfig
	}
	current, err := s.GetDingTalkConfig(ctx)
	if err != nil {
		return err
	}
	config := mergeDingTalkConfig(*current, input)
	if !config.Enabled {
		return fmt.Errorf("%w: DingTalk is disabled", ErrInvalidConfig)
	}
	if err := validateDingTalkConfig(&config); err != nil {
		return fmt.Errorf("%w: %s", ErrInvalidConfig, err)
	}
	return notificationTestError(notification.SendDingTalkText(ctx, config.WebhookURL, config.Secret, "EasySSH DingTalk 通知测试"))
}

func (s *service) TestWeComConnection(ctx context.Context, input *protocol.WeComConfigUpdate) error {
	if input == nil {
		return ErrInvalidConfig
	}
	current, err := s.GetWeComConfig(ctx)
	if err != nil {
		return err
	}
	config := mergeWeComConfig(*current, input)
	if !config.Enabled {
		return fmt.Errorf("%w: WeCom is disabled", ErrInvalidConfig)
	}
	if err := validateWeComConfig(&config); err != nil {
		return fmt.Errorf("%w: %s", ErrInvalidConfig, err)
	}
	return notificationTestError(notification.SendWeComText(ctx, config.WebhookURL, "EasySSH WeCom 通知测试"))
}

// Transport and provider errors can echo saved passwords, tokens or request URLs.
// Return a stable failure without exposing those values through the test endpoint.
func notificationTestError(err error) error {
	if err == nil {
		return nil
	}
	if errors.Is(err, context.Canceled) {
		return fmt.Errorf("%w: request canceled", ErrConnectionTest)
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return fmt.Errorf("%w: request timed out", ErrConnectionTest)
	}
	return ErrConnectionTest
}
