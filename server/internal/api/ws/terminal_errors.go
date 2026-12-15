package ws

import (
	"errors"
	"strings"

	"github.com/easyssh/shared/sshutil"
	"github.com/easyssh/shared/terminalwire"
)

type terminalErrorInfo struct {
	Code    string
	Message string
}

func isTerminalSSHAuthError(err error) bool {
	return terminalwire.CredentialIssue(err, "keyboard_interactive_required", "attempted methods", "failed to decrypt password", "failed to decrypt private key")
}

func isTerminalPrivateKeyPassphraseError(err error) bool {
	return terminalwire.PassphraseCode(err) != ""
}

func classifyTerminalInitError(err error) terminalErrorInfo {
	if err == nil {
		return terminalErrorInfo{}
	}

	raw := err.Error()
	message := strings.ToLower(raw)
	info := terminalErrorInfo{
		Code:    "initialization_failed",
		Message: raw,
	}

	switch {
	case errors.Is(err, sshutil.ErrForwardingDenied):
		info.Code = "ssh_forwarding_denied"
	case strings.Contains(message, "authentication cancelled") ||
		strings.Contains(message, "private key passphrase cancelled"):
		info.Code = "auth_cancelled"
	case strings.Contains(message, "private_key_passphrase_required"):
		info.Code = "private_key_passphrase_required"
	case strings.Contains(message, "private_key_passphrase_invalid"):
		info.Code = "private_key_passphrase_invalid"
	case strings.Contains(message, "failed to parse private key"):
		info.Code = "private_key_invalid"
	case strings.Contains(message, "failed to decrypt private key"):
		info.Code = "private_key_decrypt_failed"
	case strings.Contains(message, "failed to decrypt password"):
		info.Code = "password_decrypt_failed"
	case strings.Contains(message, "keyboard_interactive_required"):
		info.Code = "keyboard_interactive_required"
	case strings.Contains(message, "server credential is required"):
		info.Code = "credential_required"
	case strings.Contains(message, "unable to authenticate") ||
		strings.Contains(message, "permission denied") ||
		strings.Contains(message, "authentication failed"):
		info.Code = "auth_failed"
	case strings.Contains(message, "connection refused"):
		info.Code = "connection_refused"
	case strings.Contains(message, "no route to host"):
		info.Code = "no_route_to_host"
	case strings.Contains(message, "network is unreachable"):
		info.Code = "network_unreachable"
	case strings.Contains(message, "i/o timeout") ||
		strings.Contains(message, "deadline exceeded"):
		info.Code = "connection_timeout"
	case strings.Contains(message, "host key verification failed"):
		info.Code = "host_key_changed"
	case strings.Contains(message, "host key trust has been revoked"):
		info.Code = "host_key_revoked"
	case strings.Contains(message, "no common algorithm"):
		info.Code = "ssh_algorithm_mismatch"
	}

	return info
}
