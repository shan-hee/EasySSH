package sftp

import (
	"context"
	"fmt"
	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/shared/protocol"
	"strings"
	"sync"
	"time"

	"github.com/easyssh/server/internal/domain/server"
	sshDomain "github.com/easyssh/server/internal/domain/ssh"
	"github.com/easyssh/shared/secretcrypto"
	"github.com/easyssh/shared/sshutil"
	"github.com/google/uuid"

	"log/slog"
)

// PooledClient 独占借出的 SFTP 客户端；释放后可归还池复用。
type PooledClient struct {
	*Client
	pool     *Pool
	key      string
	serverID uuid.UUID
	sshConn  *pooledSSHConn

	permitAcquired bool
	releaseOnce    sync.Once
	lease          *access.Lease
	stopCancel     func() bool
	cancelDone     chan struct{}
}

// Credential 是一次性 SFTP 建连凭据，只用于当前连接池建连，不负责持久化。
type Credential struct {
	AuthMethod           server.AuthMethod
	Secret               string
	Password             string
	PrivateKey           string
	PrivateKeyPassphrase string
}

func (c Credential) toSSHCredential() sshDomain.Credential {
	return sshDomain.Credential{
		AuthMethod:           c.AuthMethod,
		Secret:               c.Secret,
		Password:             c.Password,
		PrivateKey:           c.PrivateKey,
		PrivateKeyPassphrase: c.PrivateKeyPassphrase,
	}
}

// Release 释放本次 SFTP 会话，并归还 SSH 引用
func (pc *PooledClient) Release() {
	pc.releaseOnce.Do(func() {
		if pc.stopCancel != nil && !pc.stopCancel() {
			<-pc.cancelDone
		}
		if pc.lease != nil {
			pc.lease.Close(nil)
		}

		if pc.Client != nil {
			if pc.sshConn != nil {
				pc.sshConn.releaseSFTP(pc.Client)
			} else {
				_ = pc.Client.CloseSFTP()
			}
		}
		if pc.pool != nil && pc.permitAcquired {
			pc.pool.releasePermit(pc.key)
		}
		if pc.pool != nil && pc.sshConn != nil {
			pc.pool.releaseSSH(pc.key, pc.sshConn)
		}
	})
}

// Close 强制关闭底层 SSH 并从池中移除
func (pc *PooledClient) Close() error {
	pc.Release()
	if pc.pool != nil && pc.sshConn != nil {
		pc.pool.forceRemoveSSH(pc.key, pc.sshConn)
	}
	return nil
}

// IsHealthy 检查底层 SSH 是否健康
func (pc *PooledClient) IsHealthy() bool {
	if pc.sshConn == nil {
		return false
	}
	return pc.sshConn.IsHealthy()
}

// DeleteFile 直接删除文件
func (pc *PooledClient) DeleteFile(path string) error {
	if pc.Client == nil {
		return fmt.Errorf("sftp client not initialized")
	}
	return pc.Client.DeleteFile(path)
}

// pooledSSHConn 池化的 SSH 连接
type pooledSSHConn struct {
	Revision         int64
	CredentialDigest [32]byte
	Client           *sshDomain.Client
	Actor            protocol.Actor
	ServerID         uuid.UUID
	refCount         int
	createdAt        time.Time
	lastUsedAt       time.Time
	closing          bool
	lifeWarned       bool
	idleSFTP         []*Client
	mu               sync.RWMutex
}

// 每条 SSH 最多保留两个空闲 SFTP 通道；操作期间独占，取消不影响其他借用者。
func (sc *pooledSSHConn) acquireSFTP(ctx context.Context, serverID uuid.UUID) (*Client, error) {
	sc.mu.Lock()
	for len(sc.idleSFTP) > 0 {
		last := len(sc.idleSFTP) - 1
		client := sc.idleSFTP[last]
		sc.idleSFTP[last] = nil
		sc.idleSFTP = sc.idleSFTP[:last]
		if !client.closed.Load() {
			sc.mu.Unlock()
			return client, nil
		}
	}
	sc.mu.Unlock()
	return NewClient(ctx, sc.Client, &server.Server{ID: serverID})
}

func (sc *pooledSSHConn) releaseSFTP(client *Client) {
	sc.mu.Lock()
	if !sc.closing && !client.closed.Load() && len(sc.idleSFTP) < 2 {
		sc.idleSFTP = append(sc.idleSFTP, client)
		sc.mu.Unlock()
		return
	}
	sc.mu.Unlock()
	_ = client.CloseSFTP()
}

func (sc *pooledSSHConn) IncRef() {
	sc.mu.Lock()
	defer sc.mu.Unlock()
	sc.refCount++
	sc.lastUsedAt = time.Now()
}

func (sc *pooledSSHConn) DecRef() int {
	sc.mu.Lock()
	defer sc.mu.Unlock()
	sc.refCount--
	if sc.refCount < 0 {
		sc.refCount = 0
	}
	sc.lastUsedAt = time.Now()
	return sc.refCount
}

func (sc *pooledSSHConn) GetRefCount() int {
	sc.mu.RLock()
	defer sc.mu.RUnlock()
	return sc.refCount
}

func (sc *pooledSSHConn) IsHealthy() bool {
	sc.mu.RLock()
	defer sc.mu.RUnlock()
	return !sc.closing && sc.Client != nil && sc.Client.IsConnected()
}

func (sc *pooledSSHConn) MarkClosing() {
	sc.mu.Lock()
	defer sc.mu.Unlock()
	sc.closing = true
}

func (sc *pooledSSHConn) IsClosing() bool {
	sc.mu.RLock()
	defer sc.mu.RUnlock()
	return sc.closing
}

// Pool SFTP 连接池（引用计数模式）
type Pool struct {
	mu              sync.RWMutex
	connections     map[string]*pooledSSHConn // key -> SSH 连接
	encryptor       *crypto.Encryptor
	hostKeyCallback sshutil.HostKeyPolicy
	serverService   server.Service
	serverRepo      server.Repository
	credentialStore *sshDomain.RuntimeCredentialStore
	connTimeout     time.Duration // 连接超时时间
	log             *slog.Logger

	maxIdleTime     time.Duration
	cleanupInterval time.Duration
	maxLifeTime     time.Duration
	maxSftpSessions int
	semaphores      map[string]chan struct{}

	stopCh   chan struct{}
	stopped  chan struct{}
	stopOnce sync.Once
}

// NewPool 创建新的连接池
func NewPool(
	config *PoolConfig,
	encryptor *crypto.Encryptor,
	hostKeyCallback sshutil.HostKeyPolicy,
	serverService server.Service,
	serverRepo server.Repository,
	credentialStore *sshDomain.RuntimeCredentialStore,
) *Pool {
	if config == nil {
		config = DefaultPoolConfig()
	}

	maxIdle := config.MaxIdleTime
	if maxIdle <= 0 {
		maxIdle = 2 * time.Minute
	}
	cleanupInterval := config.CleanupInterval
	if cleanupInterval <= 0 {
		cleanupInterval = 30 * time.Second
	}
	connTimeout := config.ConnTimeout
	if connTimeout <= 0 {
		connTimeout = 10 * time.Second
	}
	maxSftpSessions := config.MaxSFTPSessionsPerConn
	if maxSftpSessions < 0 {
		maxSftpSessions = 0
	}

	p := &Pool{
		connections:     make(map[string]*pooledSSHConn),
		encryptor:       encryptor,
		hostKeyCallback: hostKeyCallback,
		serverService:   serverService,
		serverRepo:      serverRepo,
		credentialStore: credentialStore,
		connTimeout:     connTimeout,
		log:             slog.With("module", "SFTP Pool"),
		maxIdleTime:     maxIdle,
		cleanupInterval: cleanupInterval,
		maxLifeTime:     config.MaxLifeTime,
		maxSftpSessions: maxSftpSessions,
		semaphores:      make(map[string]chan struct{}),
		stopCh:          make(chan struct{}),
		stopped:         make(chan struct{}),
	}

	go p.cleanupLoop()
	return p
}

func (p *Pool) updateServerOSIfEmpty(ctx context.Context, srv *server.Server, sshClient *sshDomain.Client) {
	if p.serverRepo == nil || srv == nil || sshClient == nil || strings.TrimSpace(srv.OS) != "" {
		return
	}

	osValue, err := sshClient.DetectOS(ctx)
	if err != nil {
		p.log.Warn("Failed to detect server OS", "serverID", srv.ID.String(), "error", err)
		return
	}
	osValue = strings.TrimSpace(osValue)
	if osValue == "" {
		return
	}

	if err := p.serverRepo.UpdateOSIfEmpty(ctx, srv.ID, osValue); err != nil {
		p.log.Warn("Failed to update server OS", "serverID", srv.ID.String(), "error", err)
	}
}

// PoolConfig 连接池配置
type PoolConfig struct {
	MaxIdleTime            time.Duration
	CleanupInterval        time.Duration
	MaxLifeTime            time.Duration // 连接最大寿命（可选）
	ConnTimeout            time.Duration // SSH 连接超时（可选）
	MaxSFTPSessionsPerConn int           // 单条 SSH 上最大并发 SFTP 会话数（0 表示不限制）
}

// DefaultPoolConfig 返回默认配置
func DefaultPoolConfig() *PoolConfig {
	return &PoolConfig{
		MaxIdleTime:            2 * time.Minute,
		CleanupInterval:        30 * time.Second,
		ConnTimeout:            10 * time.Second,
		MaxSFTPSessionsPerConn: 8,
	}
}

// makeKey 生成连接唯一标识
func makeKey(scope access.Scope, serverID uuid.UUID) string {
	return string(scope.Actor().Kind) + ":" + scope.Actor().SessionID + ":" + serverID.String()
}

// Get 获取一次 SFTP 会话（底层 SSH 复用），并限制每条 SSH 的并发 SFTP 会话数
func (p *Pool) Get(ctx context.Context, serverID uuid.UUID, action protocol.Action) (client *PooledClient, err error) {
	return p.get(ctx, serverID, action, true)
}

// GetWithCredential 使用临时凭据获取一次 SFTP 会话。凭据只用于创建新的底层 SSH 连接。
func (p *Pool) GetWithCredential(ctx context.Context, serverID uuid.UUID, action protocol.Action, credential Credential, extraOpts ...sshDomain.ClientOption) (client *PooledClient, err error) {
	if !access.Current(ctx).IsOwner() {
		if credential.AuthMethod != "" || credential.Secret != "" || credential.Password != "" || credential.PrivateKey != "" || credential.PrivateKeyPassphrase != "" {
			return nil, access.ErrForbidden
		}
		return p.get(ctx, serverID, action, true, extraOpts...)
	}
	if !credential.AuthMethod.IsValid() {
		return nil, fmt.Errorf("unsupported auth method: %s", credential.AuthMethod)
	}

	opts := sshDomain.CredentialOptions(&sshDomain.Credential{
		AuthMethod:           credential.AuthMethod,
		Secret:               credential.Secret,
		Password:             credential.Password,
		PrivateKey:           credential.PrivateKey,
		PrivateKeyPassphrase: credential.PrivateKeyPassphrase,
	})
	opts = append(opts, extraOpts...)

	client, err = p.get(ctx, serverID, action, false, opts...)
	if err != nil {
		return nil, err
	}

	if p.credentialStore != nil {
		p.credentialStore.Set(ctx, serverID, client.sshConn.Revision, client.sshConn.CredentialDigest, credential.toSSHCredential())
	}

	return client, nil
}

func (p *Pool) get(ctx context.Context, serverID uuid.UUID, action protocol.Action, allowReuse bool, opts ...sshDomain.ClientOption) (client *PooledClient, err error) {
	scope, scopeErr := access.FromContext(ctx)
	if scopeErr != nil {
		return nil, scopeErr
	}
	if err := scope.Check(ctx, access.Requirement{Action: protocol.WorkspaceRead, ServerID: serverID.String()}); err != nil {
		return nil, err
	}
	switch action {
	case protocol.FilesList, protocol.FilesRead, protocol.FilesDownload, protocol.FilesUpload, protocol.FilesWrite, protocol.FilesDelete:
	default:
		return nil, access.ErrForbidden
	}
	lease, leaseErr := scope.OpenWork(ctx, access.Task, access.Requirement{Action: action, ServerID: serverID.String()})
	if leaseErr != nil {
		return nil, leaseErr
	}
	ctx = lease.Context()
	defer func() {
		if err != nil || client == nil {
			lease.Close(err)
			return
		}
		if err = scope.Check(ctx, access.Requirement{Action: action, ServerID: serverID.String()}); err != nil {
			client.Release()
			client = nil
			lease.Close(err)
			return
		}
		client.Client.ctx = ctx
		client.Client.action = action
		client.lease = lease
		client.cancelDone = make(chan struct{})
		borrowed := client
		client.stopCancel = context.AfterFunc(ctx, func() { defer close(borrowed.cancelDone); _ = borrowed.Client.CloseSFTP() })
	}()
	srv, err := p.serverService.GetByID(ctx, scope, serverID)
	if err != nil {
		return nil, err
	}
	key := makeKey(scope, serverID)

	permitAcquired, err := p.acquirePermit(ctx, key)
	if err != nil {
		return nil, err
	}
	// 出错时归还 permit
	defer func() {
		if err != nil && permitAcquired {
			p.releasePermit(key)
		}
	}()

	// 尝试复用 SSH 连接（在池锁内完成存在性检查 + IncRef，避免竞态）
	p.mu.Lock()
	sshConn, exists := p.connections[key]
	if allowReuse && exists && sshConn.Revision == srv.ConnectionRevision && sshConn.IsHealthy() {
		sshConn.IncRef()
		p.mu.Unlock()

		// 优先借用空闲 SFTP 通道（池锁外）
		sftpClient, createErr := sshConn.acquireSFTP(ctx, serverID)
		if createErr != nil {
			if ctx.Err() != nil {
				p.releaseSSH(key, sshConn)
				return nil, ctx.Err()
			}
			p.log.Warn("基于现有 SSH 创建 SFTP 失败，摘除并尝试重建",
				"key", key,
				"error", createErr)
			p.invalidateSSHConn(key, sshConn)

			newSSH, newErr := p.createNewSSH(ctx, srv, allowReuse, opts...)
			if newErr != nil {
				err = createErr
				return nil, err
			}
			newSFTP, newErr := newSSH.acquireSFTP(ctx, serverID)
			if newErr != nil {
				p.invalidateSSHConn(key, newSSH)
				err = newErr
				return nil, err
			}

			client = &PooledClient{
				Client:         newSFTP,
				pool:           p,
				key:            key,
				serverID:       serverID,
				sshConn:        newSSH,
				permitAcquired: permitAcquired,
			}
			return client, nil
		}

		p.log.Debug("复用现有 SSH 连接",
			"key", key,
			"refCount", sshConn.GetRefCount())
		client = &PooledClient{
			Client:         sftpClient,
			pool:           p,
			key:            key,
			serverID:       serverID,
			sshConn:        sshConn,
			permitAcquired: permitAcquired,
		}
		return client, nil
	}

	if exists && !allowReuse {
		delete(p.connections, key)
		p.mu.Unlock()
		p.markClosingAndMaybeClose(sshConn)
		newSSH, newErr := p.createNewSSH(ctx, srv, false, opts...)
		if newErr != nil {
			err = newErr
			return nil, err
		}
		newSFTP, newErr := newSSH.acquireSFTP(ctx, serverID)
		if newErr != nil {
			p.invalidateSSHConn(key, newSSH)
			err = newErr
			return nil, err
		}

		client = &PooledClient{
			Client:         newSFTP,
			pool:           p,
			key:            key,
			serverID:       serverID,
			sshConn:        newSSH,
			permitAcquired: permitAcquired,
		}
		return client, nil
	}

	if exists {
		delete(p.connections, key)
	}
	p.mu.Unlock()

	if exists && sshConn != nil {
		p.log.Debug("SSH 连接不健康或关闭中，移除",
			"key", key)
		p.markClosingAndMaybeClose(sshConn)
	}

	// 创建新 SSH 连接
	newSSH, err := p.createNewSSH(ctx, srv, allowReuse, opts...)
	if err != nil {
		return nil, err
	}

	sftpClient, err := newSSH.acquireSFTP(ctx, serverID)
	if err != nil {
		p.invalidateSSHConn(key, newSSH)
		return nil, err
	}

	client = &PooledClient{
		Client:         sftpClient,
		pool:           p,
		key:            key,
		serverID:       serverID,
		sshConn:        newSSH,
		permitAcquired: permitAcquired,
	}
	return client, nil
}

// createNewSSH 创建新的 SSH 连接并加入池
func (p *Pool) createNewSSH(ctx context.Context, srv *server.Server, allowReuse bool, opts ...sshDomain.ClientOption) (*pooledSSHConn, error) {
	serverID := srv.ID
	scope, scopeErr := access.FromContext(ctx)
	if scopeErr != nil {
		return nil, scopeErr
	}
	if err := scope.Check(ctx, access.Requirement{Action: protocol.WorkspaceRead, ServerID: serverID.String()}); err != nil {
		return nil, err
	}
	key := makeKey(scope, serverID)

	// 双重检查（持有写锁）
	p.mu.Lock()
	if allowReuse {
		if existing, exists := p.connections[key]; exists && existing.Revision == srv.ConnectionRevision && existing.IsHealthy() {
			existing.IncRef()
			p.mu.Unlock()
			p.log.Debug("复用刚创建的 SSH 连接",
				"key", key,
				"refCount", existing.GetRefCount())
			return existing, nil
		}
	} else if existing, exists := p.connections[key]; exists {
		delete(p.connections, key)
		p.mu.Unlock()
		p.markClosingAndMaybeClose(existing)
		p.mu.Lock()
	}
	p.mu.Unlock()

	// 如果调用方没有设置 deadline，则用池的连接超时兜底
	ctxToUse := ctx
	if _, ok := ctx.Deadline(); !ok {
		var cancel context.CancelFunc
		ctxToUse, cancel = context.WithTimeout(ctx, p.connTimeout)
		defer cancel()
	}

	// Resolve cached credentials against the exact snapshot used for this dial.
	if allowReuse && p.credentialStore != nil {
		if credential, ok := p.credentialStore.Get(ctxToUse, serverID, srv.ConnectionRevision, srv.CredentialDigest()); ok {
			opts = append(sshDomain.CredentialOptions(credential), opts...)
		}
	}

	// 创建 SSH 客户端并使用 ctx 建连（可取消）
	sshClient, err := sshDomain.NewClient(ctxToUse, srv, p.encryptor, p.hostKeyCallback, opts...)
	if err != nil {
		return nil, fmt.Errorf("failed to create SSH client: %w", err)
	}

	if err := sshClient.ConnectContext(ctxToUse, srv.Host, srv.Port); err != nil {
		_ = sshClient.Close()
		return nil, fmt.Errorf("failed to connect: %w", err)
	}

	current, err := p.serverService.GetByID(ctxToUse, scope, serverID)
	if err != nil || current.ConnectionRevision != srv.ConnectionRevision || current.CredentialDigest() != srv.CredentialDigest() {
		_ = sshClient.Close()
		return nil, access.ErrResourceChanged
	}

	// 更新服务器状态
	srv.UpdateStatus(server.StatusOnline)
	if p.serverRepo != nil {
		connectedAt := time.Now().UTC()
		if err := p.serverRepo.UpdateStatusObserved(ctxToUse, srv.ID, srv.Status, &connectedAt, connectedAt); err != nil {
			p.log.Warn("Failed to update server status", "error", err)
		}
	}
	go p.updateServerOSIfEmpty(ctx, srv, sshClient)

	newConn := &pooledSSHConn{
		Client: sshClient,
		Actor:  scope.Actor(), ServerID: serverID, Revision: srv.ConnectionRevision, CredentialDigest: srv.CredentialDigest(),
		refCount:   1,
		createdAt:  time.Now(),
		lastUsedAt: time.Now(),
	}

	// 加入连接池（持有写锁）
	p.mu.Lock()
	if allowReuse {
		if existing, exists := p.connections[key]; exists && existing.Revision == srv.ConnectionRevision && existing.IsHealthy() {
			existing.IncRef()
			p.mu.Unlock()
			go newConn.Client.Close()
			p.log.Debug("复用其他 goroutine 创建的 SSH 连接",
				"key", key,
				"refCount", existing.GetRefCount())
			return existing, nil
		}
	} else if existing, exists := p.connections[key]; exists {
		delete(p.connections, key)
		p.mu.Unlock()
		p.markClosingAndMaybeClose(existing)
		p.mu.Lock()
	}
	displaced := p.connections[key]
	p.connections[key] = newConn
	p.mu.Unlock()
	if displaced != nil {
		p.markClosingAndMaybeClose(displaced)
	}

	p.log.Debug("创建新 SSH 连接",
		"key", key,
		"serverHost", fmt.Sprintf("%s:%d", srv.Host, srv.Port))
	return newConn, nil
}

// releaseSSH 释放 SSH 引用计数
func (p *Pool) releaseSSH(key string, conn *pooledSSHConn) {
	if conn == nil {
		return
	}

	// 判断该连接是否仍为池内当前连接
	p.mu.RLock()
	current, exists := p.connections[key]
	isCurrent := exists && current == conn
	p.mu.RUnlock()

	newRefCount := conn.DecRef()
	p.log.Debug("释放 SSH 连接",
		"key", key,
		"refCount", newRefCount)

	if newRefCount == 0 {
		// 若不是当前池内连接或已标记关闭中，则立即关闭
		if !isCurrent || conn.IsClosing() {
			if conn.Client != nil {
				_ = conn.Client.Close()
			}
			return
		}
		p.log.Debug("SSH 引用计数归零，进入空闲",
			"key", key)
	}
}

// forceRemoveSSH 强制从池中移除 SSH 连接（无视引用计数）
func (p *Pool) forceRemoveSSH(key string, conn *pooledSSHConn) {
	p.mu.Lock()
	current, exists := p.connections[key]
	if exists && current == conn {
		delete(p.connections, key)
	}
	p.mu.Unlock()

	if exists && conn != nil && conn.Client != nil {
		_ = conn.Client.Close()
		p.log.Debug("强制移除 SSH 连接",
			"key", key)
	}
}

// CloseByKey 关闭特定 key 的连接（用于用户主动关闭 SFTP 面板）
func (p *Pool) CloseByKey(ctx context.Context, serverID uuid.UUID) {
	key := makeKey(access.Current(ctx), serverID)

	p.mu.Lock()
	conn, exists := p.connections[key]
	if exists {
		delete(p.connections, key)
	}
	p.mu.Unlock()

	// 不要直接 Close，避免误伤并发中的请求；标记 closing 并在 refCount 归零后关闭
	if exists && conn != nil {
		p.markClosingAndMaybeClose(conn)
		p.log.Debug("主动关闭 SSH 连接(延迟到空闲)",
			"key", key)
	}
}

// InvalidateResource removes old transports after a trusted owner mutation.
func (p *Pool) InvalidateResource(ownerID, serverID uuid.UUID) {
	p.mu.Lock()
	var affected []*pooledSSHConn
	for key, conn := range p.connections {
		if conn.Actor.Kind == protocol.Owner && conn.Actor.ID == ownerID.String() && conn.ServerID == serverID {
			delete(p.connections, key)
			affected = append(affected, conn)
		}
	}
	p.mu.Unlock()
	for _, conn := range affected {
		p.markClosingAndMaybeClose(conn)
	}
}

// CloseAll 关闭所有连接（用于服务器关闭时）
func (p *Pool) CloseAll() {
	p.log.Info("关闭所有连接")

	// 停止清理协程
	p.stopOnce.Do(func() {
		close(p.stopCh)
		<-p.stopped
	})

	p.mu.Lock()
	allClients := make([]*pooledSSHConn, 0, len(p.connections))
	for _, client := range p.connections {
		allClients = append(allClients, client)
	}
	p.connections = make(map[string]*pooledSSHConn)
	p.mu.Unlock()

	// 关闭所有连接
	for _, client := range allClients {
		if client != nil && client.Client != nil {
			client.Client.Close()
		}
	}

	p.log.Info("已关闭所有连接", "count", len(allClients))
}

// cleanupLoop 后台清理空闲连接
func (p *Pool) cleanupLoop() {
	ticker := time.NewTicker(p.cleanupInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ticker.C:
			p.cleanupOnce()
		case <-p.stopCh:
			close(p.stopped)
			return
		}
	}
}

// cleanupOnce 按空闲时间/最大寿命清理连接
func (p *Pool) cleanupOnce() {
	now := time.Now()
	var toClose []*pooledSSHConn
	var toProbe []struct {
		key  string
		conn *pooledSSHConn
	}

	p.mu.Lock()
	for key, conn := range p.connections {
		refCount := conn.GetRefCount()
		if refCount > 0 {
			// 仍在使用，仅记录可能的寿命超限（限频一次）
			if p.maxLifeTime > 0 && now.Sub(conn.createdAt) > p.maxLifeTime {
				conn.mu.Lock()
				if !conn.lifeWarned {
					conn.lifeWarned = true
					p.log.Warn("连接寿命超限但仍在使用",
						"key", key,
						"age", now.Sub(conn.createdAt),
						"refCount", refCount)
				}
				conn.mu.Unlock()
			}
			continue
		}

		// 若连接已标记 closing，空闲后立即回收
		if conn.IsClosing() {
			delete(p.connections, key)
			toClose = append(toClose, conn)
			continue
		}

		idleDuration := now.Sub(conn.lastUsedAt)
		ageDuration := now.Sub(conn.createdAt)
		if idleDuration > p.maxIdleTime || (p.maxLifeTime > 0 && ageDuration > p.maxLifeTime) {
			delete(p.connections, key)
			toClose = append(toClose, conn)
			continue
		}

		// 仍为空闲但未超时的连接，做一次 keepalive 探测
		if conn.Client != nil {
			toProbe = append(toProbe, struct {
				key  string
				conn *pooledSSHConn
			}{key: key, conn: conn})
		}
	}
	p.mu.Unlock()

	// 锁外做 keepalive，失败则摘除连接
	for _, item := range toProbe {
		if !p.keepAlive(item.conn) {
			p.log.Warn("空闲 keepalive 失败，驱逐连接", "key", item.key)
			p.evictSSHConn(item.key, item.conn)
		}
	}

	for _, conn := range toClose {
		if conn != nil && conn.Client != nil {
			_ = conn.Client.Close()
		}
	}

	if len(toClose) > 0 {
		p.log.Info("清理空闲连接", "count", len(toClose))
	}
}

// invalidateSSHConn 将不健康 SSH 连接移除并关闭（可在锁外调用）
func (p *Pool) invalidateSSHConn(key string, conn *pooledSSHConn) {
	if conn == nil {
		return
	}

	// 从池中摘除，避免后续复用
	p.mu.Lock()
	current, ok := p.connections[key]
	if ok && current == conn {
		delete(p.connections, key)
	}
	p.mu.Unlock()

	// 回滚一次引用（当前调用场景都已为本次请求 IncRef）
	newRef := conn.DecRef()
	conn.MarkClosing()

	// 只有在无人使用时才真正关闭，避免误伤并发请求
	if newRef == 0 && conn.Client != nil {
		_ = conn.Client.Close()
	}
}

// markClosingAndMaybeClose 标记连接关闭中，并在空闲时关闭（不回滚引用）
func (p *Pool) markClosingAndMaybeClose(conn *pooledSSHConn) {
	if conn == nil {
		return
	}
	conn.MarkClosing()
	if conn.GetRefCount() == 0 && conn.Client != nil {
		go conn.Client.Close()
	}
}

// acquirePermit 为指定 key 获取一个 SFTP 会话许可
func (p *Pool) acquirePermit(ctx context.Context, key string) (bool, error) {
	if p.maxSftpSessions <= 0 {
		return false, nil
	}

	p.mu.Lock()
	sem, ok := p.semaphores[key]
	if !ok {
		sem = make(chan struct{}, p.maxSftpSessions)
		p.semaphores[key] = sem
	}
	p.mu.Unlock()

	select {
	case sem <- struct{}{}:
		return true, nil
	case <-ctx.Done():
		return false, ctx.Err()
	}
}

// releasePermit 归还一个 SFTP 会话许可
func (p *Pool) releasePermit(key string) {
	if p.maxSftpSessions <= 0 {
		return
	}
	p.mu.RLock()
	sem := p.semaphores[key]
	p.mu.RUnlock()
	if sem == nil {
		return
	}
	select {
	case <-sem:
	default:
	}
}

// evictSSHConn 摘除 SSH 连接并在空闲时关闭（不回滚引用）
func (p *Pool) evictSSHConn(key string, conn *pooledSSHConn) {
	if conn == nil {
		return
	}

	p.mu.Lock()
	current, ok := p.connections[key]
	if ok && current == conn {
		delete(p.connections, key)
	}
	p.mu.Unlock()

	conn.MarkClosing()
	if conn.GetRefCount() == 0 && conn.Client != nil {
		_ = conn.Client.Close()
	}
}

// keepAlive 对空闲 SSH 发送一次 keepalive 探测
func (p *Pool) keepAlive(conn *pooledSSHConn) bool {
	if conn == nil || conn.Client == nil {
		return false
	}
	raw := conn.Client.GetRawConnection()
	if raw == nil {
		return false
	}

	done := make(chan error, 1)
	go func() {
		_, _, err := raw.SendRequest("keepalive@openssh.com", true, nil)
		done <- err
	}()

	timeout := 2 * time.Second
	if p.connTimeout < timeout {
		timeout = p.connTimeout
	}

	select {
	case err := <-done:
		return err == nil
	case <-time.After(timeout):
		return false
	}
}

// Stats 返回连接池统计信息
func (p *Pool) Stats() protocol.SFTPPoolStats {
	p.mu.RLock()
	defer p.mu.RUnlock()
	result := protocol.SFTPPoolStats{TotalConnections: len(p.connections), Connections: make([]protocol.SFTPPoolConnection, 0, len(p.connections))}
	for key, conn := range p.connections {
		conn.mu.RLock()
		detail := protocol.SFTPPoolConnection{
			Key: key, RefCount: conn.refCount, CreatedAt: conn.createdAt, LastUsedAt: conn.lastUsedAt,
			IsHealthy: !conn.closing && conn.Client != nil && conn.Client.IsConnected(),
		}
		conn.mu.RUnlock()
		if detail.RefCount > 0 {
			result.ActiveConnections++
		} else {
			result.IdleConnections++
		}
		result.Connections = append(result.Connections, detail)
	}
	return result
}
