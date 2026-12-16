package notification

import (
	"errors"
	"fmt"

	"github.com/easyssh/server/internal/pkg/mailclient"
	mail "github.com/wneessen/go-mail"
)

type EmailConfig struct {
	SMTP       mailclient.Config
	FromEmail  string
	FromName   string
	SystemName string
}

type EmailService struct {
	config EmailConfig
	client *mail.Client
}

func NewEmailService(config EmailConfig) (*EmailService, error) {
	switch {
	case config.SMTP.Host == "":
		return nil, errors.New("SMTP host is required")
	case config.SMTP.Port == 0:
		return nil, errors.New("SMTP port is required")
	case config.FromEmail == "":
		return nil, errors.New("from email is required")
	}
	if config.SystemName == "" {
		config.SystemName = "EasySSH"
	}
	client, err := mailclient.New(config.SMTP)
	if err != nil {
		return nil, fmt.Errorf("create SMTP client: %w", err)
	}
	return &EmailService{config: config, client: client}, nil
}
