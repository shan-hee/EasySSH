// Package routes declares the HTTP and WebSocket API by feature.
package routes

import (
	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/server/internal/api/rest"
	"github.com/easyssh/server/internal/api/ws"
	"github.com/gin-gonic/gin"
)

// Guards are built once at startup. Each route still declares a separate
// authorization policy; authentication and policy checks are not interchangeable.
type Guards struct {
	Owner, Visitor, Execution        gin.HandlerFunc
	Audit                            gin.HandlerFunc
	LoginLimit, TwoFALimit, APILimit gin.HandlerFunc
	Runtime                          *access.Runtime
}

// Handlers are the transport boundary. This package neither builds services
// nor owns their lifetime.
type Handlers struct {
	SystemConfig   *rest.SystemConfigHandler
	InstanceBackup *rest.InstanceBackupHandler
	Runtime        *rest.RuntimeHandler
	UpdateCheck    *rest.UpdateCheckHandler

	Owner    *rest.OwnerHandler
	Grant    *rest.GrantHandler
	Access   *rest.AccessHandler
	AIConfig *rest.AIConfigHandler
	SSHKey   *rest.SSHKeyHandler
	Avatar   *rest.AvatarHandler

	Server      *rest.ServerHandler
	ServerGroup *rest.ServerGroupHandler
	SSH         *rest.SSHHandler
	Terminal    *ws.TerminalHandler
	Monitor     *ws.MonitorHandler
	Monitoring  *rest.MonitoringHandler
	Ticket      *rest.TicketHandler
	Connection  *rest.ConnectionHandler
	RDP         *rest.RDPHandler
	RDPWS       *ws.RDPHandler
	VNC         *rest.VNCHandler
	VNCWS       *ws.VNCHandler
	Docker      *rest.DockerHandler
	SystemInfo  *rest.SystemInfoHandler

	SFTP        *rest.SFTPHandler
	SFTPAuthWS  *ws.SFTPAuthHandler
	TransferJob *rest.TransferJobHandler

	Content           *rest.ContentHandler
	AuditLog          *rest.AuditLogHandler
	Dashboard         *rest.DashboardHandler
	InboxNotification *rest.InboxNotificationHandler
	Realtime          *rest.RealtimeHandler
	OperationRecord   *rest.OperationRecordHandler

	Script        *rest.ScriptHandler
	BatchTask     *rest.BatchTaskHandler
	ScheduledTask *rest.ScheduledTaskHandler
	TaskCenter    *rest.TaskCenterHandler

	Security           *rest.SecurityHandler
	Retention          *rest.RetentionHandler
	AIContext          *rest.AIContextHandler
	NotificationConfig *rest.NotificationConfigHandler

	AIRuntimeConfig *rest.AIRuntimeConfigHandler
	Automation      *rest.AutomationHandler
	AISession       *rest.AISessionHandler
	ChatConnection  *rest.ChatConnectionHandler

	Sync *rest.SyncHandler
}

// Register attaches every API group to the same policy registry.
func (h *Handlers) Register(v1 *middleware.PolicyRoutes, g Guards) {
	h.public(v1)
	h.identity(v1, g)
	h.connections(v1, g)
	h.files(v1, g)
	h.activity(v1, g)
	h.tasks(v1, g)
	h.settings(v1, g)
	h.assistant(v1, g)
	h.sync(v1, g)
}
