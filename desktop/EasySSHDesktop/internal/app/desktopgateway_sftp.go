package app

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/easyssh/shared/protocol"
	"golang.org/x/crypto/ssh"
)

func (g *DesktopGateway) handleSFTPAuth(w http.ResponseWriter, r *http.Request) {
	if !g.validateRequest(r) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	serverID := strings.TrimSpace(r.URL.Query().Get("serverId"))
	if serverID == "" {
		serverID = strings.TrimSpace(r.URL.Query().Get("server_id"))
	}
	if serverID == "" {
		http.Error(w, "server id is required", http.StatusBadRequest)
		return
	}

	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true,
	})
	if err != nil {
		log.Printf("desktop sftp auth websocket accept failed: %v", err)
		return
	}
	defer conn.Close(websocket.StatusNormalClosure, "closed")

	ctx, cancel := context.WithTimeout(r.Context(), desktopGatewayTerminalInitTimeout)
	defer cancel()
	runtime := &desktopGatewayTerminalRuntime{
		conn:     conn,
		prompts:  map[string]chan protocol.TerminalAuthResponse{},
		hostKeys: map[string]chan protocol.TerminalHostKeyResponse{},
		serverID: serverID,
	}

	writeStatus := func(status string) {
		data, _ := json.Marshal(protocol.SFTPAuthStatus{Status: status})
		_ = runtime.writeJSON(ctx, protocol.TerminalEnvelope{
			Type: string(protocol.SFTPAuthServerMessageTypeStatus),
			Data: data,
		})
	}
	writeError := func(code string, err error) {
		message := ""
		if err != nil {
			message = err.Error()
		}
		data, _ := json.Marshal(protocol.TerminalError{
			Error:   code,
			Message: message,
		})
		_ = runtime.writeJSON(ctx, protocol.TerminalEnvelope{
			Type: string(protocol.TerminalServerMessageTypeError),
			Data: data,
		})
	}

	server, err := g.serverService.getByIDRaw(serverID)
	if err != nil {
		writeError("server_not_found", err)
		return
	}
	runtime.serverName = serverDisplayName(server)

	writeStatus("authenticating")
	start, err := runtime.readSFTPAuthStart(ctx)
	if err != nil {
		writeError("sftp_auth_request_failed", err)
		return
	}

	authCtx, cancelAuth := context.WithCancel(ctx)
	defer cancelAuth()
	readerDone := make(chan struct{})
	defer func() { cancelAuth(); _ = conn.CloseNow(); <-readerDone }()
	go func() { defer close(readerDone); runtime.readSFTPAuthMessages(authCtx, cancelAuth) }()

	authMethod := normalizeDesktopGatewayAuthMethod(DesktopServerAuthMethod(start.AuthMethod), server.AuthMethod)
	credential := &DesktopSSHCredential{
		AuthMethod:           authMethod,
		Secret:               start.Secret,
		Password:             start.Password,
		PrivateKey:           start.PrivateKey,
		PrivateKeyPassphrase: start.PrivateKeyPassphrase,
	}

	if g.sftpService == nil {
		writeError("sftp_service_unavailable", errors.New("file service is unavailable"))
		return
	}
	g.sftpService.authenticatedMu.Lock()
	version := g.sftpService.authenticatedVersion
	g.sftpService.authenticatedMu.Unlock()
	client, closer, revision, err := g.connectDesktopSFTPAuthSSH(authCtx, runtime, server, credential)
	if err != nil {
		code, message := classifyDesktopGatewaySFTPAuthError(err)
		writeError(code, errors.New(message))
		return
	}
	if authCtx.Err() != nil {
		closer()
		return
	}

	if err = g.sftpService.setAuthenticatedSSHClient(serverID, client, closer, revision, version); err != nil {
		writeError("sftp_service_unavailable", err)
		return
	}
	g.serverService.setTemporaryCredential(serverID, revision, server.credentialDigest(), *credential)

	data, _ := json.Marshal(protocol.SFTPAuthStatus{Status: "authenticated"})
	_ = runtime.writeJSON(ctx, protocol.TerminalEnvelope{
		Type: string(protocol.SFTPAuthServerMessageTypeAuthenticated),
		Data: data,
	})
}

func (g *DesktopGateway) connectDesktopSFTPAuthSSH(
	ctx context.Context,
	runtime *desktopGatewayTerminalRuntime,
	server DesktopServer,
	credential *DesktopSSHCredential,
) (*ssh.Client, func(), int64, error) {
	var keyboardInteractive ssh.KeyboardInteractiveChallenge
	if runtime != nil {
		keyboardInteractive = runtime.keyboardInteractiveChallenge(ctx)
	}
	authMethods, err := buildDesktopServerSSHAuthMethodsWithCredentialAndKeyboard(server, credential, keyboardInteractive)
	if err != nil {
		return nil, nil, 0, err
	}
	if len(authMethods) == 0 {
		return nil, nil, 0, errors.New("server credential is required")
	}

	var negotiatedHostKey ssh.PublicKey
	config := &ssh.ClientConfig{
		User: server.Username,
		Auth: authMethods,
		HostKeyCallback: desktopHostKeyCallbackWithChangeApproval(func(details *DesktopHostKeyVerificationError) (bool, error) {
			if runtime == nil {
				return false, errors.New("sftp auth runtime is not available")
			}
			return runtime.requestHostKeyApproval(ctx, details)
		}),
		Timeout: 12 * time.Second,
	}
	verifyHost := config.HostKeyCallback
	config.HostKeyCallback = func(hostname string, remote net.Addr, key ssh.PublicKey) error {
		if err := verifyHost(hostname, remote, key); err != nil {
			return err
		}
		negotiatedHostKey = key
		return nil
	}
	if err := configureDesktopHostKeyAlgorithms(config, server.Host, server.Port); err != nil {
		return nil, nil, 0, err
	}
	if g.sftpService == nil {
		return nil, nil, 0, errors.New("file service is unavailable")
	}
	client, closeClient, err := g.sftpService.dialFileSSH(ctx, server, config, desktopGatewayTerminalInitTimeout, keyboardInteractive)
	if err != nil {
		return nil, nil, 0, err
	}
	// Host confirmation may advance revision during authentication. Recheck the
	// actual key and connection definition before caching that confirmed version.
	current, err := g.serverService.getByIDRaw(server.ID)
	if err != nil || !desktopSameJumpRoute(current, server) || current.Host != server.Host || current.Port != server.Port || current.Username != server.Username || current.AuthMethod != server.AuthMethod || current.Password != server.Password || current.PrivateKey != server.PrivateKey || current.SavedPrivateKeyPassphrase != server.SavedPrivateKeyPassphrase {
		closeClient()
		return nil, nil, 0, errors.New("server connection configuration changed; reconnect")
	}
	if negotiatedHostKey == nil {
		closeClient()
		return nil, nil, 0, errors.New("SSH host verification did not complete")
	}
	if err = desktopHostKeyCallback()(net.JoinHostPort(server.Host, strconv.Itoa(server.Port)), client.RemoteAddr(), negotiatedHostKey); err != nil {
		closeClient()
		return nil, nil, 0, err
	}
	return client, closeClient, current.connectionRevision, nil
}

func (r *desktopGatewayTerminalRuntime) readSFTPAuthStart(ctx context.Context) (protocol.SFTPAuthStart, error) {
	for {
		messageType, payload, err := r.conn.Read(ctx)
		if err != nil {
			return protocol.SFTPAuthStart{}, err
		}
		if messageType != websocket.MessageText {
			continue
		}

		var message protocol.TerminalEnvelope
		if err := json.Unmarshal(payload, &message); err != nil {
			continue
		}
		switch message.Type {
		case string(protocol.TerminalClientMessageTypePing):
			_ = r.writeJSON(ctx, protocol.TerminalEnvelope{
				Type: string(protocol.TerminalServerMessageTypePong),
				Data: message.Data,
			})
		case string(protocol.SFTPAuthClientMessageTypeAuthStart):
			var start protocol.SFTPAuthStart
			if len(message.Data) > 0 {
				if err := json.Unmarshal(message.Data, &start); err != nil {
					return protocol.SFTPAuthStart{}, err
				}
			}
			return start, nil
		}
	}
}

func (r *desktopGatewayTerminalRuntime) readSFTPAuthMessages(ctx context.Context, cancel context.CancelFunc) {
	defer cancel()

	for {
		messageType, payload, err := r.conn.Read(ctx)
		if err != nil {
			return
		}
		if messageType != websocket.MessageText {
			continue
		}

		var message protocol.TerminalEnvelope
		if err := json.Unmarshal(payload, &message); err != nil {
			continue
		}
		switch message.Type {
		case string(protocol.TerminalClientMessageTypePing):
			_ = r.writeJSON(ctx, protocol.TerminalEnvelope{
				Type: string(protocol.TerminalServerMessageTypePong),
				Data: message.Data,
			})
		case string(protocol.TerminalClientMessageTypeAuthResponse):
			var response protocol.TerminalAuthResponse
			if err := json.Unmarshal(message.Data, &response); err != nil {
				continue
			}
			r.resolvePrompt(response)
		case string(protocol.TerminalClientMessageTypeHostKeyResponse):
			var response protocol.TerminalHostKeyResponse
			if err := json.Unmarshal(message.Data, &response); err != nil {
				continue
			}
			r.resolveHostKeyPrompt(response)
		}
	}
}
