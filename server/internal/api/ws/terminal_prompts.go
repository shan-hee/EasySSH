package ws

import (
	"encoding/json"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/easyssh/server/internal/domain/server"
	"github.com/easyssh/server/internal/domain/sshhostkey"
	"github.com/easyssh/shared/protocol"
	"github.com/easyssh/shared/terminalwire"
	"github.com/google/uuid"
	"github.com/gorilla/websocket"
	"golang.org/x/crypto/ssh"
)

type terminalCredentialRetry struct {
	AuthMethod           server.AuthMethod
	Secret               string
	Password             string
	PrivateKey           string
	PrivateKeyPassphrase string
}

func newTerminalKeyboardInteractiveChallenge(conn *websocket.Conn, writeJSON func(interface{}) error) ssh.KeyboardInteractiveChallenge {
	return func(name, instruction string, questions []string, echos []bool) ([]string, error) {
		if len(questions) == 0 {
			return []string{}, nil
		}

		requestID := uuid.NewString()
		prompts := make([]protocol.TerminalAuthPromptItem, len(questions))
		for i, question := range questions {
			echo := false
			if i < len(echos) {
				echo = echos[i]
			}
			prompts[i] = protocol.TerminalAuthPromptItem{
				Text: question,
				Echo: echo,
			}
		}

		payload, _ := json.Marshal(protocol.TerminalAuthPrompt{
			RequestID:   requestID,
			Kind:        "keyboard_interactive",
			Name:        name,
			Instruction: instruction,
			Prompts:     prompts,
		})
		if err := writeJSON(protocol.TerminalEnvelope{Type: string(protocol.TerminalServerMessageTypeAuthPrompt), Data: payload}); err != nil {
			return nil, fmt.Errorf("failed to send authentication prompt: %w", err)
		}

		response, err := readTerminalAuthResponse(conn, writeJSON, requestID)
		if err != nil {
			return nil, err
		}
		if response.Cancelled {
			return nil, fmt.Errorf("authentication cancelled by user")
		}

		answers := make([]string, len(questions))
		copy(answers, response.Answers)
		return answers, nil
	}
}

func writeTerminalPong(writeJSON func(interface{}) error, data json.RawMessage) {
	var ping protocol.TerminalPing
	if len(data) > 0 {
		if err := json.Unmarshal(data, &ping); err != nil {
			log.Printf("Error parsing ping: %v", err)
		}
	}

	var latency terminalwire.Latency
	if err := writeJSON(latency.Pong(ping)); err != nil {
		log.Printf("Error sending pong during SSH initialization: %v", err)
	}
}

func readTerminalAuthResponse(conn *websocket.Conn, writeJSON func(interface{}) error, requestID string) (protocol.TerminalAuthResponse, error) {
	defer func() {
		_ = conn.SetReadDeadline(time.Time{})
	}()

	for {
		if err := conn.SetReadDeadline(time.Now().Add(terminalSSHAuthChallengeTimeout)); err != nil {
			return protocol.TerminalAuthResponse{}, fmt.Errorf("failed to set authentication response timeout: %w", err)
		}

		messageType, message, err := conn.ReadMessage()
		if err != nil {
			return protocol.TerminalAuthResponse{}, fmt.Errorf("failed to read authentication response: %w", err)
		}
		if messageType != websocket.TextMessage {
			continue
		}

		var msg protocol.TerminalEnvelope
		if err := json.Unmarshal(message, &msg); err != nil {
			log.Printf("Error parsing authentication response message: %v", err)
			continue
		}
		if msg.Type == string(protocol.TerminalClientMessageTypePing) {
			writeTerminalPong(writeJSON, msg.Data)
			continue
		}
		if msg.Type != string(protocol.TerminalClientMessageTypeAuthResponse) {
			continue
		}

		var response protocol.TerminalAuthResponse
		if err := json.Unmarshal(msg.Data, &response); err != nil {
			log.Printf("Error parsing authentication response payload: %v", err)
			continue
		}
		if response.RequestID != requestID {
			continue
		}

		return response, nil
	}
}

func newTerminalCredentialRetryPrompt(conn *websocket.Conn, writeJSON func(interface{}) error, srv *server.Server, attempt, maxAttempts int) (*terminalCredentialRetry, error) {
	requestID := uuid.NewString()
	authMethod := srv.Auth.AuthMethod
	if !authMethod.IsValid() {
		authMethod = server.AuthMethodPassword
	}
	prompts := make([]protocol.TerminalAuthPromptItem, 0, 2)
	factors, _ := authMethod.AuthFactors()
	for _, factor := range factors {
		switch factor {
		case server.AuthFactorPassword:
			prompts = append(prompts, protocol.TerminalAuthPromptItem{Text: "Password", Echo: false})
		case server.AuthFactorKey:
			prompts = append(prompts, protocol.TerminalAuthPromptItem{Text: "Private key", Echo: false})
		}
	}

	payload, _ := json.Marshal(protocol.TerminalAuthPrompt{
		RequestID:         requestID,
		Kind:              "credential_retry",
		Prompts:           prompts,
		AuthMethod:        string(authMethod),
		Attempt:           attempt,
		MaxAttempts:       maxAttempts,
		AttemptsRemaining: maxAttempts - attempt,
	})
	if err := writeJSON(protocol.TerminalEnvelope{Type: string(protocol.TerminalServerMessageTypeAuthPrompt), Data: payload}); err != nil {
		return nil, fmt.Errorf("failed to send credential retry prompt: %w", err)
	}

	response, err := readTerminalAuthResponse(conn, writeJSON, requestID)
	if err != nil {
		return nil, err
	}
	if response.Cancelled {
		return nil, fmt.Errorf("authentication cancelled by user")
	}

	authMethod = server.AuthMethod(response.AuthMethod)
	if authMethod == "" {
		authMethod = srv.Auth.AuthMethod
	}
	if !authMethod.IsValid() {
		return nil, fmt.Errorf("unsupported authentication method: %s", authMethod)
	}

	credential := &terminalCredentialRetry{AuthMethod: authMethod}
	password := response.Password
	privateKey := response.PrivateKey
	answerIndex := 0
	factors, _ = authMethod.AuthFactors()
	for _, factor := range factors {
		if answerIndex >= len(response.Answers) {
			break
		}
		switch factor {
		case server.AuthFactorPassword:
			if password == "" {
				password = response.Answers[answerIndex]
				answerIndex++
			}
		case server.AuthFactorKey:
			if privateKey == "" {
				privateKey = response.Answers[answerIndex]
				answerIndex++
			}
		}
	}
	if authMethod.RequiresPassword() {
		if password == "" {
			return nil, fmt.Errorf("authentication password is required")
		}
		credential.Password = password
	}
	if authMethod.RequiresPrivateKey() {
		if strings.TrimSpace(privateKey) == "" {
			return nil, fmt.Errorf("authentication private key is required")
		}
		credential.PrivateKey = privateKey
	}
	if !authMethod.RequiresPassword() && !authMethod.RequiresPrivateKey() {
		if len(response.Answers) > 0 {
			credential.Secret = response.Answers[0]
		}
	} else if authMethod == server.AuthMethodPassword {
		credential.Secret = credential.Password
	} else if authMethod == server.AuthMethodKey {
		credential.Secret = credential.PrivateKey
	}

	return credential, nil
}

func newTerminalPrivateKeyPassphrasePrompt(conn *websocket.Conn, writeJSON func(interface{}) error, attempt, maxAttempts int) (string, error) {
	requestID := uuid.NewString()

	payload, _ := json.Marshal(protocol.TerminalAuthPrompt{
		RequestID:         requestID,
		Kind:              "private_key_passphrase",
		Prompts:           []protocol.TerminalAuthPromptItem{{Text: "Private key passphrase", Echo: false}},
		AuthMethod:        string(server.AuthMethodKey),
		Attempt:           attempt,
		MaxAttempts:       maxAttempts,
		AttemptsRemaining: maxAttempts - attempt,
	})
	if err := writeJSON(protocol.TerminalEnvelope{Type: string(protocol.TerminalServerMessageTypeAuthPrompt), Data: payload}); err != nil {
		return "", fmt.Errorf("failed to send private key passphrase prompt: %w", err)
	}

	response, err := readTerminalAuthResponse(conn, writeJSON, requestID)
	if err != nil {
		return "", err
	}
	if response.Cancelled {
		return "", fmt.Errorf("private key passphrase cancelled by user")
	}
	if len(response.Answers) == 0 || response.Answers[0] == "" {
		return "", fmt.Errorf("private key passphrase is required")
	}

	return response.Answers[0], nil
}

func readTerminalHostKeyResponse(conn *websocket.Conn, writeJSON func(interface{}) error, requestID string) (protocol.TerminalHostKeyResponse, error) {
	defer func() {
		_ = conn.SetReadDeadline(time.Time{})
	}()

	for {
		if err := conn.SetReadDeadline(time.Now().Add(terminalSSHAuthChallengeTimeout)); err != nil {
			return protocol.TerminalHostKeyResponse{}, fmt.Errorf("failed to set host key response timeout: %w", err)
		}

		messageType, message, err := conn.ReadMessage()
		if err != nil {
			return protocol.TerminalHostKeyResponse{}, fmt.Errorf("failed to read host key response: %w", err)
		}
		if messageType != websocket.TextMessage {
			continue
		}

		var msg protocol.TerminalEnvelope
		if err := json.Unmarshal(message, &msg); err != nil {
			log.Printf("Error parsing host key response message: %v", err)
			continue
		}
		if msg.Type == string(protocol.TerminalClientMessageTypePing) {
			writeTerminalPong(writeJSON, msg.Data)
			continue
		}
		if msg.Type != string(protocol.TerminalClientMessageTypeHostKeyResponse) {
			continue
		}

		var response protocol.TerminalHostKeyResponse
		if err := json.Unmarshal(msg.Data, &response); err != nil {
			log.Printf("Error parsing host key response payload: %v", err)
			continue
		}
		if response.RequestID != requestID {
			continue
		}

		return response, nil
	}
}

func newTerminalHostKeyPrompt(conn *websocket.Conn, writeJSON func(interface{}) error, details *sshhostkey.HostKeyVerificationError) (bool, error) {
	requestID := uuid.NewString()

	payload := protocol.TerminalHostKeyPrompt{
		RequestID:       requestID,
		Host:            details.Host,
		Port:            details.Port,
		ExpectedKey:     details.ExpectedKey,
		ReceivedKey:     details.ReceivedKey,
		ExpectedKeyType: details.ExpectedKeyType,
		ReceivedKeyType: details.ReceivedKeyType,
		Message:         details.Message,
	}
	payloadData, _ := json.Marshal(payload)
	if err := writeJSON(protocol.TerminalEnvelope{Type: string(protocol.TerminalServerMessageTypeHostKeyPrompt), Data: payloadData}); err != nil {
		return false, fmt.Errorf("failed to send host key prompt: %w", err)
	}

	response, err := readTerminalHostKeyResponse(conn, writeJSON, requestID)
	if err != nil {
		return false, err
	}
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
}
