// Package routes declares the EasySSH HTTP surface and its access policies.
package routes

import (
	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/server/internal/api/rest"
	"github.com/easyssh/server/internal/api/ws"
	"github.com/easyssh/server/internal/domain/auditlog"
	"github.com/easyssh/server/internal/domain/auth"
	"github.com/easyssh/server/internal/domain/security"
	"github.com/gin-gonic/gin"
)

// Handlers are constructed by the application, not the router. No route may
// create a service, initiate a connection or start a worker.
type Handlers struct {
	Health             gin.HandlerFunc
	Access             *rest.AccessHandler
	AIConfig           *rest.AIConfigHandler
	AIContext          *rest.AIContextHandler
	AIRuntimeConfig    *rest.AIRuntimeConfigHandler
	AISession          *rest.AISessionHandler
	AuditLog           *rest.AuditLogHandler
	Automation         *rest.AutomationHandler
	Avatar             *rest.AvatarHandler
	BatchTask          *rest.BatchTaskHandler
	ChatConnection     *rest.ChatConnectionHandler
	Connection         *rest.ConnectionHandler
	Content            *rest.ContentHandler
	Dashboard          *rest.DashboardHandler
	Docker             *rest.DockerHandler
	Grant              *rest.GrantHandler
	InboxNotification  *rest.InboxNotificationHandler
	InstanceBackup     *rest.InstanceBackupHandler
	LocalData          *rest.LocalDataHandler
	Monitor            *ws.MonitorHandler
	Monitoring         *rest.MonitoringHandler
	NotificationConfig *rest.NotificationConfigHandler
	OperationRecord    *rest.OperationRecordHandler
	OpsContext         *rest.OpsContextHandler
	Owner              *rest.OwnerHandler
	RDP                *rest.RDPHandler
	RDPWS              *ws.RDPHandler
	Realtime           *rest.RealtimeHandler
	Retention          *rest.RetentionHandler
	Runtime            *rest.RuntimeHandler
	ScheduledTask      *rest.ScheduledTaskHandler
	Script             *rest.ScriptHandler
	Security           *rest.SecurityHandler
	Server             *rest.ServerHandler
	ServerGroup        *rest.ServerGroupHandler
	SFTP               *rest.SFTPHandler
	SFTPAuthWS         *ws.SFTPAuthHandler
	SSH                *rest.SSHHandler
	SSHKey             *rest.SSHKeyHandler
	Sync               *rest.SyncHandler
	SystemConfig       *rest.SystemConfigHandler
	SystemInfo         *rest.SystemInfoHandler
	TaskCenter         *rest.TaskCenterHandler
	Terminal           *ws.TerminalHandler
	Ticket             *rest.TicketHandler
	TransferJob        *rest.TransferJobHandler
	UpdateCheck        *rest.UpdateCheckHandler
	VNC                *rest.VNCHandler
	VNCWS              *ws.VNCHandler
}

// Guards are kept separate from endpoints so authorisation can be reviewed
// independently of how an individual handler implements its operation.
type Guards struct {
	Owner    *auth.Service
	Tickets  auth.TicketService
	Security security.Service
	Audit    auditlog.Service
	Runtime  *access.Runtime
}

type registrar struct {
	handlers      Handlers
	guards        Guards
	executionAuth gin.HandlerFunc
}

// Register mounts every API group through the same policy registrar. The caller
// installs global middleware and non-API routes before auditing the engine.
func Register(engine *gin.Engine, h Handlers, guards Guards) *middleware.PolicyRoutes {
	v1 := middleware.NewPolicyRoutes(engine.Group("/api/v1"))
	r := registrar{
		handlers: h, guards: guards,
		executionAuth: middleware.ExecutionAuth(guards.Owner, guards.Tickets, guards.Security, h.Access.Authenticate()),
	}
	r.publicRoutes(v1)
	r.identityRoutes(v1)
	r.opsContextRoutes(v1)
	r.connectionRoutes(v1)
	r.fileRoutes(v1)
	r.activityRoutes(v1)
	r.taskRoutes(v1)
	r.settingsRoutes(v1)
	r.assistantRoutes(v1)
	r.syncRoutes(v1)
	return v1
}
