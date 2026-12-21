package notification

import (
	"bytes"
	"context"
	"fmt"
	"html/template"
	"time"

	mail "github.com/wneessen/go-mail"
)

// Parse static templates once. Delivery settings are still read for every send.
var (
	alertEmail = template.Must(template.New("alert").Parse(alertTemplate))
	loginEmail = template.Must(template.New("login").Parse(loginAlertTemplate))
)

type alertData struct {
	Username, AlertType, AlertMessage, AlertTime string
}

type loginData struct {
	Device     bool
	Username   string
	DeviceName string
	IPAddress  string
	Location   string
	LoginTime  string
	SystemName string
}

func (s *EmailService) SendAlertNotification(ctx context.Context, email, username, alertType, alertMessage string, alertTime time.Time) error {
	return s.send(ctx, email, "⚠️ 系统告警通知 - EasySSH", alertEmail, alertData{
		Username: username, AlertType: alertType, AlertMessage: alertMessage, AlertTime: alertTime.Format(time.DateTime),
	})
}

func (s *EmailService) SendNewDeviceAlert(ctx context.Context, email, username, deviceName, ip, location string, loginTime time.Time) error {
	return s.send(ctx, email, "🆕 新设备登录告警 - "+s.config.SystemName, loginEmail, loginData{
		Device: true, DeviceName: deviceName, Username: username, IPAddress: ip, Location: location,
		LoginTime: loginTime.Format(time.DateTime), SystemName: s.config.SystemName,
	})
}

func (s *EmailService) SendNewLocationAlert(ctx context.Context, email, username, location, ip string, loginTime time.Time) error {
	return s.send(ctx, email, "📍 新地点登录告警 - "+s.config.SystemName, loginEmail, loginData{
		Username: username, IPAddress: ip, Location: location,
		LoginTime: loginTime.Format(time.DateTime), SystemName: s.config.SystemName,
	})
}

func (s *EmailService) send(ctx context.Context, to, subject string, tmpl *template.Template, data any) error {
	var body bytes.Buffer
	if err := tmpl.Execute(&body, data); err != nil {
		return fmt.Errorf("failed to render template: %w", err)
	}

	message := mail.NewMsg()
	if err := message.FromFormat(s.config.FromName, s.config.FromEmail); err != nil {
		return fmt.Errorf("invalid sender address: %w", err)
	}
	if err := message.To(to); err != nil {
		return fmt.Errorf("invalid recipient address: %w", err)
	}
	message.Subject(subject)
	message.SetBodyString(mail.TypeTextHTML, body.String())

	if err := s.client.DialAndSendWithContext(ctx, message); err != nil {
		return fmt.Errorf("failed to send email: %w", err)
	}
	return nil
}
