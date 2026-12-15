package app

import (
	"context"
	"errors"
	"time"

	"github.com/easyssh/shared/sftputil"
	"github.com/easyssh/shared/sshutil"
	"golang.org/x/crypto/ssh"
)

func (g *DesktopGateway) initializeTerminalSession(
	ctx context.Context,
	runtime *desktopGatewayTerminalRuntime,
	server DesktopServer,
	cols int,
	rows int,
) (result desktopGatewayTerminalInitResult) {
	defer func() {
		if result.err != nil && ctx.Err() != nil {
			result.err = ctx.Err()
		}
	}()
	runtime.serverName = serverDisplayName(server)

	var credential *DesktopSSHCredential
	client, err := g.connectDesktopSSH(ctx, runtime, server, nil)
	if err != nil && isDesktopTerminalPassphraseError(err) && server.AuthMethod.RequiresPrivateKey() {
		var lastErr error = err
		for attempt := 1; attempt <= desktopGatewayAuthMaxAttempts; attempt++ {
			passphrase, promptErr := runtime.requestPrivateKeyPassphrase(ctx, attempt, desktopGatewayAuthMaxAttempts)
			if promptErr != nil {
				return desktopGatewayTerminalInitResult{server: server, err: promptErr}
			}
			credential = &DesktopSSHCredential{
				AuthMethod:           server.AuthMethod,
				PrivateKeyPassphrase: passphrase,
			}
			client, err = g.connectDesktopSSH(ctx, runtime, server, credential)
			if err == nil {
				break
			}
			lastErr = err
			if !isDesktopTerminalPassphraseError(err) {
				break
			}
		}
		if err != nil {
			err = lastErr
		}
	}

	if err != nil && isDesktopTerminalAuthRetryable(err) {
		nextAuthMethod := server.AuthMethod
		var lastErr error = err
		for attempt := 1; attempt <= desktopGatewayAuthMaxAttempts; attempt++ {
			nextCredential, promptErr := runtime.requestCredential(ctx, nextAuthMethod, attempt, desktopGatewayAuthMaxAttempts)
			if promptErr != nil {
				return desktopGatewayTerminalInitResult{server: server, err: promptErr}
			}
			nextAuthMethod = nextCredential.AuthMethod
			credential = nextCredential
			client, err = g.connectDesktopSSH(ctx, runtime, server, credential)
			if err != nil && credential.AuthMethod.RequiresPrivateKey() && isDesktopTerminalPassphraseError(err) {
				var passphraseErr error = err
				for passphraseAttempt := 1; passphraseAttempt <= desktopGatewayAuthMaxAttempts; passphraseAttempt++ {
					passphrase, promptErr := runtime.requestPrivateKeyPassphrase(ctx, passphraseAttempt, desktopGatewayAuthMaxAttempts)
					if promptErr != nil {
						return desktopGatewayTerminalInitResult{server: server, err: promptErr}
					}
					credential.PrivateKeyPassphrase = passphrase
					client, err = g.connectDesktopSSH(ctx, runtime, server, credential)
					if err == nil {
						break
					}
					passphraseErr = err
					if !isDesktopTerminalPassphraseError(err) {
						break
					}
				}
				if err != nil {
					err = passphraseErr
				}
			}
			if err == nil {
				break
			}
			lastErr = err
			if !isDesktopTerminalAuthRetryable(err) {
				break
			}
		}
		if err != nil {
			err = lastErr
		}
	}

	if err != nil {
		return desktopGatewayTerminalInitResult{server: server, err: err}
	}

	stopInitialization := sftputil.CloseOnCancel(ctx, client.Close)
	defer stopInitialization()
	sshSession, err := client.NewSession()
	if err != nil {
		client.Close()
		return desktopGatewayTerminalInitResult{server: server, err: err}
	}

	cols, rows = runtime.terminalSize(cols, rows)
	modes := ssh.TerminalModes{
		ssh.ECHO:          1,
		ssh.TTY_OP_ISPEED: 14400,
		ssh.TTY_OP_OSPEED: 14400,
	}
	if err := sshSession.RequestPty(desktopTerminalTerm, rows, cols, modes); err != nil {
		client.Close()
		sshSession.Close()
		return desktopGatewayTerminalInitResult{server: server, err: err}
	}

	stdin, err := sshSession.StdinPipe()
	if err != nil {
		client.Close()
		sshSession.Close()
		return desktopGatewayTerminalInitResult{server: server, err: err}
	}
	stdout, err := sshSession.StdoutPipe()
	if err != nil {
		client.Close()
		sshSession.Close()
		return desktopGatewayTerminalInitResult{server: server, err: err}
	}
	stderr, err := sshSession.StderrPipe()
	if err != nil {
		client.Close()
		sshSession.Close()
		return desktopGatewayTerminalInitResult{server: server, err: err}
	}
	if err := sshSession.Shell(); err != nil {
		client.Close()
		sshSession.Close()
		return desktopGatewayTerminalInitResult{server: server, err: err}
	}

	if err := ctx.Err(); err != nil {
		_ = client.Close()
		return desktopGatewayTerminalInitResult{server: server, err: err}
	}
	return desktopGatewayTerminalInitResult{
		server:     server,
		client:     client,
		session:    sshSession,
		stdin:      stdin,
		stdout:     stdout,
		stderr:     stderr,
		credential: credential,
	}
}

func (g *DesktopGateway) connectDesktopSSH(
	ctx context.Context,
	runtime *desktopGatewayTerminalRuntime,
	server DesktopServer,
	credential *DesktopSSHCredential,
) (*ssh.Client, error) {
	if credential == nil {
		if cachedCredential, ok := g.serverService.getTemporaryCredential(server.ID, server.connectionRevision, server.credentialDigest()); ok {
			credential = cachedCredential
		}
	}
	var keyboardInteractive ssh.KeyboardInteractiveChallenge
	if runtime != nil {
		keyboardInteractive = runtime.keyboardInteractiveChallenge(ctx)
	}
	authMethods, err := buildDesktopServerSSHAuthMethodsWithCredentialAndKeyboard(server, credential, keyboardInteractive)
	if err != nil {
		return nil, err
	}
	if len(authMethods) == 0 {
		return nil, errors.New("server credential is required")
	}

	config := &ssh.ClientConfig{
		User: server.Username,
		Auth: authMethods,
		HostKeyCallback: desktopHostKeyCallbackWithChangeApproval(func(details *DesktopHostKeyVerificationError) (bool, error) {
			if runtime == nil {
				return false, errors.New("terminal runtime is not available")
			}
			return runtime.requestHostKeyApproval(ctx, details)
		}),
		Timeout: 12 * time.Second,
	}
	if err := configureDesktopHostKeyAlgorithms(config, server.Host, server.Port); err != nil {
		return nil, err
	}
	return dialDesktopSSH(ctx, server, config, keyboardInteractive)
}

func measureDesktopSSHLatency(ctx context.Context, client *ssh.Client) (time.Duration, error) {
	started := time.Now()
	bounded, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	_, err := sshutil.CommandOutput(bounded, client, "true", 4096)
	if err != nil {
		return 0, err
	}
	return time.Since(started), nil
}
