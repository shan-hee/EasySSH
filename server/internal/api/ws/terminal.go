package ws

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"sync"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/api/middleware"
	"github.com/easyssh/server/internal/domain/completion"
	"github.com/easyssh/server/internal/domain/operationrecord"
	"github.com/easyssh/server/internal/domain/opscontext"
	"github.com/easyssh/server/internal/domain/server"
	sshDomain "github.com/easyssh/server/internal/domain/ssh"
	"github.com/easyssh/server/internal/domain/sshhostkey"
	"github.com/easyssh/shared/protocol"
	"github.com/easyssh/shared/secretcrypto"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/gorilla/websocket"
)

// TerminalHandler WebSocket 终端处理器
type TerminalHandler struct {
	serverService     server.Service
	serverRepo        server.Repository
	sessionManager    *sshDomain.SessionManager
	encryptor         *crypto.Encryptor
	operationRecords  operationrecord.Service
	hostKeyService    *sshhostkey.Service // SSH主机密钥验证服务
	completionService completion.Service  // 补全服务
	credentialStore   *sshDomain.RuntimeCredentialStore
	collection        *opscontext.CollectionService
}

// NewTerminalHandler 创建终端处理器
func NewTerminalHandler(serverService server.Service, serverRepo server.Repository, sessionManager *sshDomain.SessionManager, encryptor *crypto.Encryptor, operationRecords operationrecord.Service, hostKeyService *sshhostkey.Service, completionService completion.Service, credentialStore *sshDomain.RuntimeCredentialStore, collection *opscontext.CollectionService) *TerminalHandler {
	return &TerminalHandler{
		serverService:     serverService,
		serverRepo:        serverRepo,
		sessionManager:    sessionManager,
		encryptor:         encryptor,
		operationRecords:  operationRecords,
		hostKeyService:    hostKeyService,
		completionService: completionService,
		credentialStore:   credentialStore,
		collection:        collection,
	}
}

const (
	terminalSSHAuthChallengeTimeout = 2 * time.Minute
	terminalSSHInitTimeout          = 5 * time.Minute
	terminalSSHAuthRetryMaxAttempts = 3
)

// terminalConnection owns one upgraded connection. Its lifetime is bounded by
// the access lease. No async worker retains a pooled gin.Context.
type terminalConnection struct {
	handler    *TerminalHandler
	ctx        context.Context
	scope      access.Scope
	serverID   string
	serverUUID uuid.UUID
	cols, rows int
	conn       *websocket.Conn
	writeMu    sync.Mutex
	closed     bool // protected by writeMu
	activity   terminalActivity
}

// HandleSSH 处理 SSH WebSocket 连接
// WS /api/v1/ssh/terminal/:server_id
func (h *TerminalHandler) HandleSSH(c *gin.Context) {
	// 从上下文获取用户 ID
	scope, scopeErr := access.FromContext(c.Request.Context())
	if scopeErr != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
		return
	}

	// 解析服务器 ID
	serverID := c.Param("server_id")
	serverUUID, err := uuid.Parse(serverID)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_server_id"})
		return
	}
	if h.credentialStore != nil {
		defer h.credentialStore.Delete(c.Request.Context(), serverUUID)
	}

	lease, leaseErr := access.OpenStream(c.Request.Context(), access.Requirement{Action: protocol.TerminalConnect, ServerID: serverID})
	if leaseErr != nil {
		c.JSON(http.StatusForbidden, gin.H{"error": "access_denied"})
		return
	}
	defer lease.Close(nil)
	c.Request = c.Request.WithContext(lease.Context())

	// 获取终端尺寸参数
	cols := 80
	rows := 24
	if colsStr := c.Query("cols"); colsStr != "" {
		fmt.Sscanf(colsStr, "%d", &cols)
	}
	if rowsStr := c.Query("rows"); rowsStr != "" {
		fmt.Sscanf(rowsStr, "%d", &rows)
	}
	clientIP := middleware.LogClientIP(c)
	clientPort := 0 // WebSocket无法获取客户端端口，使用0

	// 升级到 WebSocket
	upgrader := ticketUpgrader(c)
	wsConn, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		log.Printf("Failed to upgrade to WebSocket: %v", err)
		return
	}
	defer wsConn.Close()
	wsConn.SetReadLimit(256 << 10)
	stopSocketCancel := context.AfterFunc(lease.Context(), func() { _ = wsConn.Close() })
	defer stopSocketCancel()

	tc := &terminalConnection{
		handler: h, ctx: lease.Context(), scope: scope,
		serverID: serverID, serverUUID: serverUUID,
		cols: cols, rows: rows, conn: wsConn,
	}
	tc.activity = terminalActivity{
		record: terminalOperationRecord{
			Actor: scope.Actor(), ServerID: serverUUID, SessionID: access.ConnectionFromContext(tc.ctx).Info().ID,
			ClientIP: clientIP, ClientPort: clientPort, TerminalType: "xterm-256color",
			StartedAt: time.Now().UTC(), Status: operationrecord.StatusPending,
			LifecycleEvent: "started",
		},
		persist: func(record terminalOperationRecord) error {
			return h.upsertTerminalOperationRecord(lease.Context(), record)
		},
	}
	if err := tc.activity.observe(); err != nil {
		log.Printf("[Terminal] save connection intent failed: %v", err)
		tc.fail("connection_record_unavailable", "Unable to save connection record", nil)
		return
	}
	defer tc.activity.finish(tc.ctx)
	tc.run()
}

func (tc *terminalConnection) run() {
	// 立即发送握手完成消息
	handshakeData, _ := json.Marshal(protocol.TerminalHandshake{Status: "connecting"})
	if err := tc.writeJSON(protocol.TerminalEnvelope{
		Type: string(protocol.TerminalServerMessageTypeHandshakeComplete),
		Data: handshakeData,
	}); err != nil {
		log.Printf("Error sending handshake_complete: %v", err)
		return
	}

	initCtx, cancelInit := context.WithTimeout(tc.ctx, terminalSSHInitTimeout)
	defer cancelInit()
	// Use an unbuffered hand-off. The initializer retains ownership and closes
	// its own resources if the lease expires before run takes the session.
	resultChan := make(chan terminalInitResult)
	go tc.initialize(initCtx, resultChan)

	// 等待初始化完成或超时
	var result terminalInitResult
	select {
	case result = <-resultChan:
		if result.err != nil {
			errorInfo := classifyTerminalInitError(result.err)
			if result.errCode != "" {
				errorInfo.Code = result.errCode
			}
			if errorInfo.Code == "" {
				errorInfo.Code = "initialization_failed"
			}
			if errorInfo.Message == "" {
				errorInfo.Message = result.err.Error()
			}
			tc.fail(errorInfo.Code, errorInfo.Message, result.errDetail)
			return
		}
	case <-initCtx.Done():
		if initCtx.Err() == context.DeadlineExceeded {
			tc.fail("initialization_timeout", "SSH connection timeout", nil)
		}
		return
	}
	cancelInit()

	session := result.session
	tc.handler.sessionManager.Add(session)
	defer tc.handler.sessionManager.Remove(session.ID)
	defer session.Close()
	stopSessionCancel := context.AfterFunc(tc.ctx, func() { _ = session.Close() })
	defer stopSessionCancel()

	// 发送连接成功消息
	connectedData, _ := json.Marshal(protocol.TerminalConnected{SessionID: session.ID})
	if err := tc.writeJSON(protocol.TerminalEnvelope{
		Type: string(protocol.TerminalServerMessageTypeConnected),
		Data: connectedData,
	}); err != nil {
		log.Printf("Error sending connected message: %v", err)
		return
	}

	tc.stream(result)
}
