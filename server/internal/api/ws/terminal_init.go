package ws

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"strings"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/domain/opscontext"
	"github.com/easyssh/server/internal/domain/server"
	sshDomain "github.com/easyssh/server/internal/domain/ssh"
	"github.com/easyssh/server/internal/domain/sshhostkey"
	"golang.org/x/crypto/ssh"
)

type terminalInitResult struct {
	session   *sshDomain.Session
	stdin     io.WriteCloser
	stdout    io.Reader
	stderr    io.Reader
	err       error
	errCode   string
	errDetail interface{}
}

func (tc *terminalConnection) initialize(initCtx context.Context, resultChan chan<- terminalInitResult) {
	h, scope := tc.handler, tc.scope
	serverUUID, serverID := tc.serverUUID, tc.serverID
	wsConn, safeWriteJSON := tc.conn, tc.writeJSON
	cols, rows := tc.cols, tc.rows

	var client *sshDomain.Client
	var sshSession *ssh.Session
	var initSucceeded bool
	connectionAttemptedAt := time.Now().UTC()

	defer func() {
		if initSucceeded {
			return
		}
		if sshSession != nil {
			_ = sshSession.Close()
		}
		if client != nil {
			_ = client.Close()
		}
	}()

	sendResult := func(result terminalInitResult) bool {
		select {
		case resultChan <- result:
			return true
		case <-initCtx.Done():
			return false
		}
	}

	// 获取服务器信息
	srv, err := h.serverService.GetByID(initCtx, access.Current(initCtx), serverUUID)
	if err != nil {
		sendResult(terminalInitResult{err: fmt.Errorf("server_not_found: %w", err)})
		return
	}

	tc.activity.identify(srv.Name, srv.Host)

	keyboardInteractive := newTerminalKeyboardInteractiveChallenge(wsConn, safeWriteJSON)
	hostKeyCallback := h.hostKeyService.GetOwnerApprovalPolicy(initCtx, srv.ExecutionScope(),
		func(details *sshhostkey.HostKeyVerificationError) (bool, error) {
			return newTerminalHostKeyPrompt(wsConn, safeWriteJSON, details)
		},
	)
	connectWithCredential := func(credential *terminalCredentialRetry) (*sshDomain.Client, error) {
		opts := []sshDomain.ClientOption{
			sshDomain.WithKeyboardInteractive(keyboardInteractive),
		}
		if credential != nil {
			opts = append(opts, sshDomain.CredentialOptions(&sshDomain.Credential{
				AuthMethod:           credential.AuthMethod,
				Secret:               credential.Secret,
				Password:             credential.Password,
				PrivateKey:           credential.PrivateKey,
				PrivateKeyPassphrase: credential.PrivateKeyPassphrase,
			})...)
		} else if h.credentialStore != nil {
			if cachedCredential, ok := h.credentialStore.Get(initCtx, serverUUID, srv.ConnectionRevision, srv.CredentialDigest()); ok {
				opts = append(opts, sshDomain.CredentialOptions(cachedCredential)...)
			}
		}

		nextClient, createErr := sshDomain.NewClient(initCtx,
			srv,
			h.encryptor,
			hostKeyCallback,
			opts...,
		)
		if createErr != nil {
			return nil, fmt.Errorf("client_creation_failed: %w", createErr)
		}

		if connectErr := nextClient.ConnectContext(initCtx, srv.Host, srv.Port); connectErr != nil {
			_ = nextClient.Close()
			return nil, fmt.Errorf("connection_failed: %w", connectErr)
		}

		return nextClient, nil
	}

	var credential *terminalCredentialRetry
	client, err = connectWithCredential(nil)
	if scope.IsOwner() && err != nil && isTerminalPrivateKeyPassphraseError(err) && srv.Auth.AuthMethod.RequiresPrivateKey() {
		for attempt := 1; attempt <= terminalSSHAuthRetryMaxAttempts; attempt++ {
			passphrase, promptErr := newTerminalPrivateKeyPassphrasePrompt(
				wsConn,
				safeWriteJSON,
				attempt,
				terminalSSHAuthRetryMaxAttempts,
			)
			if promptErr != nil {
				sendResult(terminalInitResult{err: fmt.Errorf("connection_failed: %w", promptErr)})
				return
			}

			credential = &terminalCredentialRetry{
				AuthMethod:           srv.Auth.AuthMethod,
				PrivateKeyPassphrase: passphrase,
			}
			client, err = connectWithCredential(credential)
			if err == nil {
				break
			}
			if !isTerminalPrivateKeyPassphraseError(err) {
				break
			}
		}
	}
	if scope.IsOwner() && err != nil && isTerminalSSHAuthError(err) {
		for attempt := 1; attempt <= terminalSSHAuthRetryMaxAttempts; attempt++ {
			nextCredential, promptErr := newTerminalCredentialRetryPrompt(
				wsConn,
				safeWriteJSON,
				srv,
				attempt,
				terminalSSHAuthRetryMaxAttempts,
			)
			if promptErr != nil {
				sendResult(terminalInitResult{err: fmt.Errorf("connection_failed: %w", promptErr)})
				return
			}

			credential = nextCredential
			client, err = connectWithCredential(credential)
			if scope.IsOwner() && err != nil && isTerminalPrivateKeyPassphraseError(err) && credential.AuthMethod.RequiresPrivateKey() {
				for passphraseAttempt := 1; passphraseAttempt <= terminalSSHAuthRetryMaxAttempts; passphraseAttempt++ {
					passphrase, passphraseErr := newTerminalPrivateKeyPassphrasePrompt(
						wsConn,
						safeWriteJSON,
						passphraseAttempt,
						terminalSSHAuthRetryMaxAttempts,
					)
					if passphraseErr != nil {
						sendResult(terminalInitResult{err: fmt.Errorf("connection_failed: %w", passphraseErr)})
						return
					}

					credential.PrivateKeyPassphrase = passphrase
					client, err = connectWithCredential(credential)
					if err == nil {
						break
					}
					if !isTerminalPrivateKeyPassphraseError(err) {
						break
					}
				}
			}
			if err == nil {
				break
			}
			if !isTerminalSSHAuthError(err) {
				break
			}
		}
	}
	if err != nil {
		// 异步更新服务器状态为离线
		go func() {
			srv.UpdateStatus(server.StatusOffline)
			if updateErr := h.serverRepo.UpdateStatusObserved(context.Background(), srv.ID, srv.Status, srv.LastConnected, connectionAttemptedAt); updateErr != nil {
				log.Printf("Failed to update server status to offline: %v", updateErr)
			}
		}()
		sendResult(terminalInitResult{err: err})
		return
	}
	if credential != nil && h.credentialStore != nil {
		h.credentialStore.Set(initCtx, serverUUID, srv.ConnectionRevision, srv.CredentialDigest(), sshDomain.Credential{
			AuthMethod:           credential.AuthMethod,
			Secret:               credential.Secret,
			Password:             credential.Password,
			PrivateKey:           credential.PrivateKey,
			PrivateKeyPassphrase: credential.PrivateKeyPassphrase,
		})
	}

	// 异步更新服务器状态为在线
	connectedAt := time.Now().UTC()
	go func() {
		srv.UpdateStatus(server.StatusOnline)
		if err := h.serverRepo.UpdateStatusObserved(context.Background(), srv.ID, srv.Status, &connectedAt, connectedAt); err != nil {
			log.Printf("Failed to update server status: %v", err)
		}
	}()

	// 创建 SSH 会话
	sshSession, err = client.NewSession(initCtx)
	if err != nil {
		sendResult(terminalInitResult{err: fmt.Errorf("session_creation_failed: %w", err)})
		return
	}

	// 创建会话记录
	session := sshDomain.NewSession(scope.Actor(), access.ConnectionFromContext(tc.ctx).Info().ID, serverID, client, cols, rows, access.ConnectionFromContext(tc.ctx).Close)
	session.SSHSession = sshSession

	// 设置终端模式
	modes := ssh.TerminalModes{
		ssh.ECHO:          1,     // 启用回显
		ssh.TTY_OP_ISPEED: 14400, // 输入速度 = 14.4kbaud
		ssh.TTY_OP_OSPEED: 14400, // 输出速度 = 14.4kbaud
	}

	// 请求伪终端
	if err := sshSession.RequestPty("xterm-256color", rows, cols, modes); err != nil {
		sendResult(terminalInitResult{err: fmt.Errorf("pty_request_failed: %w", err)})
		return
	}

	// 获取输入输出管道
	stdin, err := sshSession.StdinPipe()
	if err != nil {
		sendResult(terminalInitResult{err: fmt.Errorf("stdin_pipe_failed: %w", err)})
		return
	}

	stdout, err := sshSession.StdoutPipe()
	if err != nil {
		sendResult(terminalInitResult{err: fmt.Errorf("stdout_pipe_failed: %w", err)})
		return
	}

	stderr, err := sshSession.StderrPipe()
	if err != nil {
		sendResult(terminalInitResult{err: fmt.Errorf("stderr_pipe_failed: %w", err)})
		return
	}

	// 启动 shell
	if err := sshSession.Shell(); err != nil {
		sendResult(terminalInitResult{err: fmt.Errorf("shell_start_failed: %w", err)})
		return
	}
	go h.updateServerOSIfEmpty(tc.ctx, srv, client)

	if err := tc.activity.establish(); err != nil {
		sendResult(terminalInitResult{err: errors.New("Unable to save established connection record"), errCode: "connection_record_unavailable"})
		return
	}
	if h.collection != nil && scope.IsOwner() {
		go func() {
			if _, collectErr := h.collection.Enqueue(context.WithoutCancel(tc.ctx), serverUUID, opscontext.CollectionFirstOpen); collectErr != nil {
				log.Printf("[OpsContext] automatic collection enqueue failed: server_id=%s err=%v", serverUUID, collectErr)
			}
		}()
	}

	initSucceeded = sendResult(terminalInitResult{
		session: session,
		stdin:   stdin,
		stdout:  stdout,
		stderr:  stderr,
		err:     nil,
	})

}

func (h *TerminalHandler) updateServerOSIfEmpty(ctx context.Context, srv *server.Server, client *sshDomain.Client) {
	if srv == nil || client == nil || strings.TrimSpace(srv.OS) != "" {
		return
	}

	osValue, err := client.DetectOS(ctx)
	if err != nil {
		log.Printf("Failed to detect server OS: server_id=%s err=%v", srv.ID, err)
		return
	}
	osValue = strings.TrimSpace(osValue)
	if osValue == "" {
		return
	}

	if err := h.serverRepo.UpdateOSIfEmpty(ctx, srv.ID, osValue); err != nil {
		log.Printf("Failed to update server OS: server_id=%s err=%v", srv.ID, err)
	}
}
