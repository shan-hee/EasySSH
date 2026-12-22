package app

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

func (s *DesktopSFTPService) openSSHClientContext(ctx context.Context, serverID string) (*ssh.Client, func(), error) {
	ctx = desktopNonNilContext(ctx)
	serverID = strings.TrimSpace(serverID)
	if serverID == "" {
		return nil, nil, errors.New("server id is required")
	}
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	if mcpOriginFrom(ctx) != nil {
		return s.openSSHClientWithCredentialContext(ctx, serverID, nil)
	}
	server, err := s.serverService.getByIDStored(serverID)
	if err != nil {
		s.clearAuthenticatedSSHClient(serverID)
		return nil, nil, err
	}
	if client, release, ok := s.acquireAuthenticatedSSHClient(serverID, server.connectionRevision); ok {
		return client, release, nil
	}

	s.authenticatedMu.Lock()
	version := s.authenticatedVersion
	s.authenticatedMu.Unlock()
	client, closeClient, err := s.openSSHClientWithCredentialContext(ctx, serverID, nil)
	if err != nil {
		return nil, nil, err
	}
	current, err := s.serverService.getByIDStored(serverID)
	if err != nil || current.connectionRevision != server.connectionRevision {
		closeClient()
		return nil, nil, errors.New("server connection configuration changed; reconnect")
	}
	s.operationMu.Lock()
	if s.stopping || ctx.Err() != nil {
		s.operationMu.Unlock()
		closeClient()
		return nil, nil, errors.New("file operation stopped")
	}
	s.authenticatedMu.Lock()
	// 凭据变更/主动断开期间建立的连接不能写回连接缓存。
	if version != s.authenticatedVersion {
		s.authenticatedMu.Unlock()
		s.operationMu.Unlock()
		closeClient()
		return nil, nil, errors.New("file connection was invalidated during authentication; reconnect")
	}
	entry := s.authenticatedSSH[serverID]
	if entry == nil {
		entry = &desktopSFTPAuthenticatedSSHClient{client: client, close: closeClient, authenticatedAt: time.Now(), revision: current.connectionRevision}
		s.authenticatedSSH[serverID] = entry
		s.operationWG.Add(1)
		go func() { defer s.operationWG.Done(); s.watchAuthenticatedSSHClient(serverID, entry) }()
	}
	release := s.retainAuthenticatedSSHClient(serverID, entry)
	s.authenticatedMu.Unlock()
	s.operationMu.Unlock()
	if entry.client != client {
		closeClient()
	}
	return entry.client, release, nil
}

func (s *DesktopSFTPService) openClientContext(ctx context.Context, serverID string) (*sftp.Client, func(), error) {
	sshClient, release, err := s.openSSHClientContext(ctx, serverID)
	if err != nil {
		return nil, nil, err
	}
	client, err := desktopSFTPNewClient(ctx, sshClient)
	if err != nil {
		release()
		return nil, nil, err
	}
	return client, desktopSFTPContextCloser(ctx, func() { _ = client.Close(); release() }), nil
}

func (s *DesktopSFTPService) openClientForTransfer(ctx context.Context, serverID string, credential *DesktopSSHCredential) (*sftp.Client, func(), error) {
	if credential == nil {
		return s.openClientContext(ctx, serverID)
	}

	client, closer, err := s.openClientWithCredentialContext(ctx, serverID, credential)
	if err != nil {
		return nil, nil, err
	}

	s.clearAuthenticatedSSHClient(serverID)
	return client, closer, nil
}

func (s *DesktopSFTPService) openSSHClientWithCredentialContext(ctx context.Context, serverID string, credential *DesktopSSHCredential) (*ssh.Client, func(), error) {
	ctx = desktopNonNilContext(ctx)
	serverID = strings.TrimSpace(serverID)
	if serverID == "" {
		return nil, nil, errors.New("server id is required")
	}

	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	server, err := s.serverService.getByIDRaw(serverID)
	if err != nil {
		return nil, nil, err
	}

	if err = checkMCPServer(ctx, server); err != nil {
		return nil, nil, err
	}
	if credential == nil && mcpOriginFrom(ctx) == nil {
		credential, _ = s.serverService.getTemporaryCredential(serverID, server.connectionRevision, server.credentialDigest())
	}
	authMethods, err := buildDesktopServerSSHAuthMethodsWithCredential(server, credential)
	if err != nil {
		return nil, nil, err
	}
	if len(authMethods) == 0 {
		return nil, nil, errors.New("server credential is required")
	}

	config := &ssh.ClientConfig{
		User:            server.Username,
		Auth:            authMethods,
		HostKeyCallback: desktopHostKeyCallback(),
		Timeout:         12 * time.Second,
	}
	if err := configureDesktopHostKeyAlgorithms(config, server.Host, server.Port); err != nil {
		return nil, nil, err
	}

	client, closeClient, err := s.dialFileSSH(ctx, server, config, 12*time.Second)
	if err != nil {
		return nil, nil, err
	}
	current, err := s.serverService.getByIDRaw(serverID)
	if err != nil || current.connectionRevision != server.connectionRevision || current.credentialDigest() != server.credentialDigest() {
		closeClient()
		return nil, nil, errors.New("server connection configuration changed; reconnect")
	}
	if credential != nil {
		s.serverService.setTemporaryCredential(serverID, server.connectionRevision, server.credentialDigest(), *credential)
	}
	return client, closeClient, nil
}

func (s *DesktopSFTPService) openClientWithCredentialContext(ctx context.Context, serverID string, credential *DesktopSSHCredential) (*sftp.Client, func(), error) {
	ctx = desktopNonNilContext(ctx)
	sshClient, sshCloser, err := s.openSSHClientWithCredentialContext(ctx, serverID, credential)
	if err != nil {
		return nil, nil, err
	}

	if err := ctx.Err(); err != nil {
		sshCloser()
		return nil, nil, err
	}
	sshCloser = desktopSFTPContextCloser(ctx, sshCloser)
	sftpClient, err := desktopSFTPNewClient(ctx, sshClient)
	if err != nil {
		sshCloser()
		return nil, nil, err
	}

	closer := func() {
		_ = sftpClient.Close()
		sshCloser()
	}
	return sftpClient, desktopSFTPContextCloser(ctx, closer), nil
}
