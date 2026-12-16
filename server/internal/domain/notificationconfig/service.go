package notificationconfig

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/easyssh/shared/protocol"
	"github.com/easyssh/shared/secretcrypto"
)

var ErrInvalidConfig = errors.New("invalid notification configuration")
var ErrConnectionTest = errors.New("notification connection test failed")

type Service interface {
	GetSMTPConfig(context.Context) (*SMTPConfig, error)
	GetWebhookConfig(context.Context) (*WebhookConfig, error)
	GetDingTalkConfig(context.Context) (*DingTalkConfig, error)
	GetWeComConfig(context.Context) (*WeComConfig, error)
	GetAllConfig(context.Context) (*AllNotificationConfig, error)
	SaveAllConfig(context.Context, *protocol.NotificationConfigUpdate) error
	TestSMTPConnection(context.Context, *protocol.SMTPConfigUpdate) error
	TestWebhookConnection(context.Context, *protocol.WebhookConfigUpdate) error
	TestDingTalkConnection(context.Context, *protocol.DingTalkConfigUpdate) error
	TestWeComConnection(context.Context, *protocol.WeComConfigUpdate) error
}

type service struct {
	repo      Repository
	encryptor *crypto.Encryptor
}

func NewService(repo Repository, encryptor *crypto.Encryptor) Service {
	return &service{repo: repo, encryptor: encryptor}
}

// Malformed stored configuration is an error, never silently replaced by disabled defaults.
func decodeNotificationConfig(raw string, value any) error {
	if strings.TrimSpace(raw) == "null" {
		return errors.New("stored notification configuration is null")
	}
	if err := json.Unmarshal([]byte(raw), value); err != nil {
		return errors.New("stored notification configuration is invalid")
	}
	return nil
}

func (s *service) cryptField(value *string, section, field string, decrypt bool) error {
	if *value == "" {
		return nil
	}
	if s.encryptor == nil {
		return errors.New("notification credential encryption is unavailable")
	}
	var result string
	var err error
	aad := crypto.SecretAAD("notification_config", section, field)
	if decrypt {
		result, err = s.encryptor.DecryptSecret(*value, aad)
	} else {
		result, err = s.encryptor.EncryptSecret(*value, aad)
	}
	if err != nil {
		return fmt.Errorf("notification credential %s.%s: %w", section, field, err)
	}
	*value = result
	return nil
}

// Each channel defines its sensitive fields once for both read and write.
// Only requested sections are decoded; unchanged settings retain their ciphertext.
func readSection[C any](raw string, crypt func(*C, bool) error) (*C, error) {
	var config C
	if err := decodeNotificationConfig(raw, &config); err != nil {
		return nil, err
	}
	if err := crypt(&config, true); err != nil {
		return nil, err
	}
	return &config, nil
}

func updateSection[C comparable, U any](raw *string, update *U, crypt func(*C, bool) error,
	merge func(C, *U) C, validate func(*C) error) error {
	if update == nil {
		return nil
	}
	current, err := readSection(*raw, crypt)
	if err != nil {
		return err
	}
	config := merge(*current, update)
	if err := validate(&config); err != nil {
		return fmt.Errorf("%w: %s", ErrInvalidConfig, err)
	}
	if config == *current {
		return nil
	}
	if err := crypt(&config, false); err != nil {
		return err
	}
	data, err := json.Marshal(config)
	if err != nil {
		return err
	}
	*raw = string(data)
	return nil
}

func (s *service) cryptSMTP(config *SMTPConfig, decrypt bool) error {
	return s.cryptField(&config.Password, "smtp", "password", decrypt)
}

func (s *service) GetSMTPConfig(ctx context.Context) (*SMTPConfig, error) {
	row, err := s.repo.Get(ctx)
	if err != nil {
		return nil, err
	}
	return readSection(row.SMTPConfig, s.cryptSMTP)
}

func (s *service) cryptWebhook(config *WebhookConfig, decrypt bool) error {
	if err := s.cryptField(&config.URL, "webhook", "url", decrypt); err != nil {
		return err
	}
	return s.cryptField(&config.Secret, "webhook", "secret", decrypt)
}

func (s *service) GetWebhookConfig(ctx context.Context) (*WebhookConfig, error) {
	row, err := s.repo.Get(ctx)
	if err != nil {
		return nil, err
	}
	return readSection(row.WebhookConfig, s.cryptWebhook)
}

func (s *service) cryptDingTalk(config *DingTalkConfig, decrypt bool) error {
	if err := s.cryptField(&config.WebhookURL, "dingtalk", "webhook_url", decrypt); err != nil {
		return err
	}
	return s.cryptField(&config.Secret, "dingtalk", "secret", decrypt)
}

func (s *service) GetDingTalkConfig(ctx context.Context) (*DingTalkConfig, error) {
	row, err := s.repo.Get(ctx)
	if err != nil {
		return nil, err
	}
	return readSection(row.DingTalkConfig, s.cryptDingTalk)
}

func (s *service) cryptWeCom(config *WeComConfig, decrypt bool) error {
	return s.cryptField(&config.WebhookURL, "wecom", "webhook_url", decrypt)
}

func (s *service) GetWeComConfig(ctx context.Context) (*WeComConfig, error) {
	row, err := s.repo.Get(ctx)
	if err != nil {
		return nil, err
	}
	return readSection(row.WeComConfig, s.cryptWeCom)
}

func (s *service) GetAllConfig(ctx context.Context) (*AllNotificationConfig, error) {
	row, err := s.repo.Get(ctx)
	if err != nil {
		return nil, err
	}
	result := &AllNotificationConfig{}
	result.SMTP, err = readSection(row.SMTPConfig, s.cryptSMTP)
	if err != nil {
		return nil, err
	}
	result.Webhook, err = readSection(row.WebhookConfig, s.cryptWebhook)
	if err != nil {
		return nil, err
	}
	result.DingTalk, err = readSection(row.DingTalkConfig, s.cryptDingTalk)
	if err != nil {
		return nil, err
	}
	result.WeCom, err = readSection(row.WeComConfig, s.cryptWeCom)
	if err != nil {
		return nil, err
	}
	return result, nil
}

func (s *service) SaveAllConfig(ctx context.Context, input *protocol.NotificationConfigUpdate) error {
	if input == nil {
		return ErrInvalidConfig
	}
	if input.SMTP == nil && input.Webhook == nil && input.DingTalk == nil && input.WeCom == nil {
		return nil
	}
	return s.repo.Update(ctx, func(row *NotificationConfig) error {
		if err := updateSection(&row.SMTPConfig, input.SMTP, s.cryptSMTP, mergeSMTPConfig, validateSMTPConfig); err != nil {
			return err
		}
		if err := updateSection(&row.WebhookConfig, input.Webhook, s.cryptWebhook, mergeWebhookConfig, validateWebhookConfig); err != nil {
			return err
		}
		if err := updateSection(&row.DingTalkConfig, input.DingTalk, s.cryptDingTalk, mergeDingTalkConfig, validateDingTalkConfig); err != nil {
			return err
		}
		return updateSection(&row.WeComConfig, input.WeCom, s.cryptWeCom, mergeWeComConfig, validateWeComConfig)
	})
}
