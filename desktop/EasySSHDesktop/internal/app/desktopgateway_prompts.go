package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/easyssh/shared/protocol"
	"golang.org/x/crypto/ssh"
)

func (r *desktopGatewayTerminalRuntime) registerPrompt(ch chan protocol.TerminalAuthResponse) string {
	id := fmt.Sprintf("desktop-terminal-auth-%d", time.Now().UnixNano())
	r.promptMu.Lock()
	r.prompts[id] = ch
	r.promptMu.Unlock()
	return id
}

func (r *desktopGatewayTerminalRuntime) unregisterPrompt(id string) {
	r.promptMu.Lock()
	delete(r.prompts, id)
	r.promptMu.Unlock()
}

func (r *desktopGatewayTerminalRuntime) resolvePrompt(response protocol.TerminalAuthResponse) {
	r.promptMu.Lock()
	ch := r.prompts[response.RequestID]
	r.promptMu.Unlock()
	if ch == nil {
		return
	}
	select {
	case ch <- response:
	default:
	}
}

func (r *desktopGatewayTerminalRuntime) registerHostKeyPrompt(ch chan protocol.TerminalHostKeyResponse) string {
	id := fmt.Sprintf("desktop-terminal-host-key-%d", time.Now().UnixNano())
	r.promptMu.Lock()
	r.hostKeys[id] = ch
	r.promptMu.Unlock()
	return id
}

func (r *desktopGatewayTerminalRuntime) unregisterHostKeyPrompt(id string) {
	r.promptMu.Lock()
	delete(r.hostKeys, id)
	r.promptMu.Unlock()
}

func (r *desktopGatewayTerminalRuntime) resolveHostKeyPrompt(response protocol.TerminalHostKeyResponse) {
	r.promptMu.Lock()
	ch := r.hostKeys[response.RequestID]
	r.promptMu.Unlock()
	if ch == nil {
		return
	}
	select {
	case ch <- response:
	default:
	}
}

func (r *desktopGatewayTerminalRuntime) requestCredential(
	ctx context.Context,
	authMethod DesktopServerAuthMethod,
	attempt int,
	maxAttempts int,
) (*DesktopSSHCredential, error) {
	ch := make(chan protocol.TerminalAuthResponse, 1)
	id := r.registerPrompt(ch)
	defer r.unregisterPrompt(id)

	authMethod = normalizeDesktopGatewayAuthMethod(authMethod, DesktopServerAuthPassword)
	factors, _ := authMethod.AuthFactors()
	prompts := make([]protocol.TerminalAuthPromptItem, 0, len(factors))
	for _, factor := range factors {
		switch factor {
		case DesktopServerAuthFactorPassword:
			prompts = append(prompts, protocol.TerminalAuthPromptItem{
				Text: "Password",
				Echo: false,
			})
		case DesktopServerAuthFactorKey:
			prompts = append(prompts, protocol.TerminalAuthPromptItem{
				Text: "Private key",
				Echo: false,
			})
		}
	}
	if len(prompts) == 0 {
		prompts = append(prompts, protocol.TerminalAuthPromptItem{
			Text: "Password",
			Echo: false,
		})
	}

	prompt := protocol.TerminalAuthPrompt{
		RequestID:         id,
		Kind:              "credential_retry",
		Name:              r.serverName,
		Prompts:           prompts,
		AuthMethod:        string(authMethod),
		Attempt:           attempt,
		MaxAttempts:       maxAttempts,
		AttemptsRemaining: maxAttempts - attempt,
	}
	data, _ := json.Marshal(prompt)
	if err := r.writeJSON(ctx, protocol.TerminalEnvelope{Type: string(protocol.TerminalServerMessageTypeAuthPrompt), Data: data}); err != nil {
		return nil, err
	}

	select {
	case response := <-ch:
		if response.Cancelled {
			return nil, errors.New("auth_cancelled")
		}
		nextMethod := normalizeDesktopGatewayAuthMethod(DesktopServerAuthMethod(response.AuthMethod), authMethod)
		password, privateKey := desktopGatewayCredentialValues(nextMethod, response)

		return &DesktopSSHCredential{
			AuthMethod: nextMethod,
			Secret:     firstString(response.Answers),
			Password:   password,
			PrivateKey: privateKey,
		}, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (r *desktopGatewayTerminalRuntime) keyboardInteractiveChallenge(ctx context.Context) ssh.KeyboardInteractiveChallenge {
	return func(name string, instruction string, questions []string, echos []bool) ([]string, error) {
		if len(questions) == 0 {
			return []string{}, nil
		}

		ch := make(chan protocol.TerminalAuthResponse, 1)
		id := r.registerPrompt(ch)
		defer r.unregisterPrompt(id)

		prompts := make([]protocol.TerminalAuthPromptItem, len(questions))
		for index, question := range questions {
			echo := false
			if index < len(echos) {
				echo = echos[index]
			}
			prompts[index] = protocol.TerminalAuthPromptItem{
				Text: question,
				Echo: echo,
			}
		}

		prompt := protocol.TerminalAuthPrompt{
			RequestID:   id,
			Kind:        "keyboard_interactive",
			Name:        name,
			Instruction: instruction,
			Prompts:     prompts,
		}
		data, _ := json.Marshal(prompt)
		if err := r.writeJSON(ctx, protocol.TerminalEnvelope{Type: string(protocol.TerminalServerMessageTypeAuthPrompt), Data: data}); err != nil {
			return nil, err
		}

		select {
		case response := <-ch:
			if response.Cancelled {
				return nil, errors.New("auth_cancelled")
			}
			answers := make([]string, len(questions))
			copy(answers, response.Answers)
			return answers, nil
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

func (r *desktopGatewayTerminalRuntime) requestHostKeyApproval(ctx context.Context, details *DesktopHostKeyVerificationError) (bool, error) {
	ch := make(chan protocol.TerminalHostKeyResponse, 1)
	id := r.registerHostKeyPrompt(ch)
	defer r.unregisterHostKeyPrompt(id)

	payload := protocol.TerminalHostKeyPrompt{
		RequestID:       id,
		Host:            details.Host,
		Port:            details.Port,
		ExpectedKey:     details.ExpectedKey,
		ReceivedKey:     details.ReceivedKey,
		ExpectedKeyType: details.ExpectedKeyType,
		ReceivedKeyType: details.ReceivedKeyType,
		Message:         details.Message,
	}
	data, _ := json.Marshal(payload)
	if err := r.writeJSON(ctx, protocol.TerminalEnvelope{Type: string(protocol.TerminalServerMessageTypeHostKeyPrompt), Data: data}); err != nil {
		return false, err
	}

	select {
	case response := <-ch:
		if !response.Accepted {
			return false, nil
		}
		if response.Fingerprint != "" && response.Fingerprint != details.ReceivedKey {
			return false, fmt.Errorf(
				"host key response fingerprint mismatch: approved %s, expected %s",
				response.Fingerprint,
				details.ReceivedKey,
			)
		}
		return true, nil
	case <-ctx.Done():
		return false, ctx.Err()
	}
}

func (r *desktopGatewayTerminalRuntime) requestPrivateKeyPassphrase(ctx context.Context, attempt int, maxAttempts int) (string, error) {
	ch := make(chan protocol.TerminalAuthResponse, 1)
	id := r.registerPrompt(ch)
	defer r.unregisterPrompt(id)

	prompt := protocol.TerminalAuthPrompt{
		RequestID: id,
		Kind:      "private_key_passphrase",
		Name:      r.serverName,
		Prompts: []protocol.TerminalAuthPromptItem{{
			Text: "Private key passphrase",
			Echo: false,
		}},
		AuthMethod:        string(DesktopServerAuthKey),
		Attempt:           attempt,
		MaxAttempts:       maxAttempts,
		AttemptsRemaining: maxAttempts - attempt,
	}
	data, _ := json.Marshal(prompt)
	if err := r.writeJSON(ctx, protocol.TerminalEnvelope{Type: string(protocol.TerminalServerMessageTypeAuthPrompt), Data: data}); err != nil {
		return "", err
	}

	select {
	case response := <-ch:
		if response.Cancelled {
			return "", errors.New("auth_cancelled")
		}
		if response.PrivateKeyPassphrase != "" {
			return response.PrivateKeyPassphrase, nil
		}
		if response.PrivateKeyPassphraseSnake != "" {
			return response.PrivateKeyPassphraseSnake, nil
		}
		return firstString(response.Answers), nil
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

func normalizeDesktopGatewayAuthMethod(method DesktopServerAuthMethod, fallback DesktopServerAuthMethod) DesktopServerAuthMethod {
	method = normalizeDesktopServerAuthMethod(method)
	if method.IsValid() {
		return method
	}
	return fallback
}

func desktopGatewayCredentialValues(method DesktopServerAuthMethod, response protocol.TerminalAuthResponse) (string, string) {
	password := response.Password
	privateKey := response.PrivateKey

	answers := response.Answers
	answerIndex := 0
	factors, ok := method.AuthFactors()
	if !ok {
		return "", ""
	}
	for _, factor := range factors {
		if factor != DesktopServerAuthFactorPassword && factor != DesktopServerAuthFactorKey {
			continue
		}
		if answerIndex >= len(answers) {
			break
		}
		switch factor {
		case DesktopServerAuthFactorPassword:
			if password == "" {
				password = answers[answerIndex]
			}
		case DesktopServerAuthFactorKey:
			if strings.TrimSpace(privateKey) == "" {
				privateKey = answers[answerIndex]
			}
		}
		answerIndex++
	}
	return password, privateKey
}
