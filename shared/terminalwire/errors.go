package terminalwire

import "strings"

// Legacy error text comes from multiple SSH libraries. These classifiers only
// interpret existing messages; typed host-key checks, policy and user prompts
// stay in the owning host. A host may opt in to its own additional markers.
func CredentialIssue(err error, extra ...string) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	for _, marker := range [...]string{
		"server credential is required", "unable to authenticate", "permission denied",
		"authentication failed", "no supported methods remain", "failed to parse private key",
	} {
		if strings.Contains(msg, marker) {
			return true
		}
	}
	for _, marker := range extra {
		if marker != "" && strings.Contains(msg, marker) {
			return true
		}
	}
	return false
}

func PassphraseCode(err error) string {
	if err == nil {
		return ""
	}
	msg := strings.ToLower(err.Error())
	switch {
	case strings.Contains(msg, "private_key_passphrase_required"):
		return "private_key_passphrase_required"
	case strings.Contains(msg, "private_key_passphrase_invalid"):
		return "private_key_passphrase_invalid"
	default:
		return ""
	}
}

// SFTPError is the common fallback after the host has checked typed errors.
// Keep the wire codes and precedence stable across Web and desktop clients.
func SFTPError(err error, credentialIssue bool) (string, string) {
	if err == nil {
		return "sftp_auth_failed", ""
	}
	raw := err.Error()
	msg := strings.ToLower(raw)
	switch {
	case strings.Contains(msg, "host key verification failed"):
		return "sftp_host_key_changed", raw
	case strings.Contains(msg, "host key trust has been revoked"):
		return "host_key_revoked", raw
	case strings.Contains(msg, "auth_cancelled") || strings.Contains(msg, "authentication cancelled"):
		return "auth_cancelled", "Authentication cancelled"
	case PassphraseCode(err) != "":
		return "sftp_" + PassphraseCode(err), raw
	case strings.Contains(msg, "keyboard_interactive_required"):
		return "keyboard_interactive_required", raw
	case credentialIssue:
		return "sftp_credential_required", raw
	default:
		return "sftp_auth_failed", raw
	}
}
