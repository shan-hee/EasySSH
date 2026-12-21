package notificationconfig

import (
	"errors"
	"fmt"
	"net/url"
	"strings"
	"unicode/utf8"
)

func validateSMTPConfig(config *SMTPConfig) error {
	if config == nil {
		return ErrInvalidConfig
	}
	if utf8.RuneCountInString(config.Host) > 4096 {
		return errors.New("smtp.host is too long")
	}
	if utf8.RuneCountInString(config.Username) > 4096 {
		return errors.New("smtp.username is too long")
	}
	if utf8.RuneCountInString(config.Password) > 4096 {
		return errors.New("smtp.password is too long")
	}
	if utf8.RuneCountInString(config.FromEmail) > 4096 {
		return errors.New("smtp.from_email is too long")
	}
	if utf8.RuneCountInString(config.FromName) > 4096 {
		return errors.New("smtp.from_name is too long")
	}

	if !config.Enabled {
		return nil
	}

	if config.Host == "" {
		return errors.New("SMTP host is required")
	}
	if config.Port < 1 || config.Port > 65535 {
		return errors.New("SMTP port must be between 1 and 65535")
	}
	if config.Username == "" {
		return errors.New("SMTP username is required")
	}
	if config.FromEmail == "" {
		return errors.New("from email is required")
	}
	if config.FromName == "" {
		return errors.New("from name is required")
	}

	// 验证邮箱格式
	if !strings.Contains(config.FromEmail, "@") {
		return errors.New("invalid email format")
	}

	return nil
}

func validateWebhookConfig(config *WebhookConfig) error {
	if config == nil {
		return ErrInvalidConfig
	}
	if utf8.RuneCountInString(config.URL) > 8192 {
		return errors.New("webhook.url is too long")
	}
	if utf8.RuneCountInString(config.Secret) > 4096 {
		return errors.New("webhook.secret is too long")
	}
	if utf8.RuneCountInString(config.Method) > 4096 {
		return errors.New("webhook.method is too long")
	}

	if !config.Enabled {
		return nil
	}

	if config.URL == "" {
		return errors.New("webhook URL is required")
	}

	// 验证URL格式
	if err := validateNotificationURL(config.URL); err != nil {
		return fmt.Errorf("invalid webhook URL: %w", err)
	}

	// 验证HTTP方法
	if config.Method != "GET" && config.Method != "POST" {
		return errors.New("webhook method must be GET or POST")
	}

	return nil
}

func validateDingTalkConfig(config *DingTalkConfig) error {
	if config == nil {
		return ErrInvalidConfig
	}
	return validateRobotConfig("dingtalk", config.Enabled, config.WebhookURL, config.Secret)
}

func validateWeComConfig(config *WeComConfig) error {
	if config == nil {
		return ErrInvalidConfig
	}
	return validateRobotConfig("wecom", config.Enabled, config.WebhookURL, "")
}

func validateRobotConfig(channel string, enabled bool, endpoint, secret string) error {
	if utf8.RuneCountInString(endpoint) > 8192 {
		return fmt.Errorf("%s.webhook_url is too long", channel)
	}
	if utf8.RuneCountInString(secret) > 4096 {
		return fmt.Errorf("%s.secret is too long", channel)
	}
	if !enabled {
		return nil
	}
	if endpoint == "" {
		return fmt.Errorf("%s webhook URL is required", channel)
	}
	if err := validateNotificationURL(endpoint); err != nil {
		return fmt.Errorf("invalid %s webhook URL: %w", channel, err)
	}
	return nil
}

func validateNotificationURL(raw string) error {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Hostname() == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.User != nil || parsed.Fragment != "" {
		return errors.New("an absolute HTTP(S) URL without userinfo or fragment is required")
	}
	return nil
}
