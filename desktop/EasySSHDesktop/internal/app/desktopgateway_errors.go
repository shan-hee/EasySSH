package app

import (
	"errors"
	"strings"

	"github.com/easyssh/shared/sshutil"
	"github.com/easyssh/shared/terminalwire"
)

func classifyDesktopGatewayTerminalError(err error) (string, string) {
	message := err.Error()
	lower := strings.ToLower(message)
	var hostKeyErr *DesktopHostKeyVerificationError
	switch {
	case errors.Is(err, sshutil.ErrForwardingDenied):
		return "ssh_forwarding_denied", message
	case errors.As(err, &hostKeyErr):
		return "host_key_changed", message
	case errors.Is(err, errDesktopHostKeyRevoked):
		return "host_key_revoked", message
	case strings.Contains(lower, "host key verification failed"):
		return "host_key_changed", message
	case strings.Contains(lower, "host key trust has been revoked"):
		return "host_key_revoked", message
	case strings.Contains(lower, "auth_cancelled"):
		return "auth_cancelled", "Authentication cancelled"
	case strings.Contains(lower, "private_key_passphrase_required"):
		return "private_key_passphrase_required", message
	case strings.Contains(lower, "private_key_passphrase_invalid"):
		return "private_key_passphrase_invalid", message
	case strings.Contains(lower, "failed to parse private key"):
		return "private_key_invalid", message
	case strings.Contains(lower, "server credential is required"):
		return "credential_required", message
	case isDesktopTerminalAuthRetryable(err):
		return "auth_failed", message
	case strings.Contains(lower, "connection refused"):
		return "connection_refused", message
	case strings.Contains(lower, "no route to host"):
		return "no_route_to_host", message
	case strings.Contains(lower, "network is unreachable"):
		return "network_unreachable", message
	case strings.Contains(lower, "timeout") || strings.Contains(lower, "deadline exceeded"):
		return "connection_timeout", message
	default:
		return "initialization_failed", message
	}
}

func classifyDesktopGatewaySFTPAuthError(err error) (string, string) {
	if err == nil {
		return "sftp_auth_failed", ""
	}

	message := err.Error()

	var hostKeyErr *DesktopHostKeyVerificationError
	switch {
	case errors.As(err, &hostKeyErr):
		return "sftp_host_key_changed", message
	case errors.Is(err, errDesktopHostKeyRevoked):
		return "host_key_revoked", message

	}
	return terminalwire.SFTPError(err, isDesktopTerminalAuthRetryable(err))
}

func isDesktopTerminalAuthRetryable(err error) bool {
	return terminalwire.CredentialIssue(err, "attempted methods")
}

func isDesktopTerminalPassphraseError(err error) bool {
	return terminalwire.PassphraseCode(err) != ""
}
