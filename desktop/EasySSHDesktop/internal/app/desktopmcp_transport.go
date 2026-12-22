package app

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"io"
	"net"
	"os"
	"os/exec"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const mcpTokenEnv = "EASYSSH_MCP_TOKEN"
const mcpTrayEnv = "EASYSSH_MCP_TRAY_START"

// Bind both proofs to fresh nonces. Neither the bearer credential nor MCP
// messages are sent to an endpoint before it proves knowledge of the secret.
func mcpProof(token, role string, nonces []byte) []byte {
	mac := hmac.New(sha256.New, []byte(token))
	mac.Write([]byte("easyssh-mcp-v1/" + role))
	mac.Write(nonces)
	return mac.Sum(nil)
}

func runMCPBridge() error {
	token := os.Getenv(mcpTokenEnv)
	_ = os.Unsetenv(mcpTokenEnv)
	id, secret, ok := strings.Cut(token, ".")
	if !ok || len(id) != 36 || len(secret) != 43 || uuid.Validate(id) != nil {
		return errors.New("missing or invalid EASYSSH_MCP_TOKEN")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	conn, err := dialMCP(ctx)
	if err != nil {
		settings, e := readMCPSettings()
		if e != nil || !settings.Enabled || !settings.AutoStart {
			return errors.New("start EasySSH Desktop and enable local MCP")
		}
		path, e := os.Executable()
		if e != nil {
			return e
		}
		cmd := exec.Command(path)
		if settings.Minimized {
			cmd.Env = append(os.Environ(), mcpTrayEnv+"=1")
		}
		if e = cmd.Start(); e != nil {
			return e
		}
		_ = cmd.Process.Release()
		for err != nil {
			select {
			case <-ctx.Done():
				return errors.New("EasySSH Desktop did not start MCP in time")
			case <-time.After(150 * time.Millisecond):
			}
			conn, err = dialMCP(ctx)
		}
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	nonces := make([]byte, 64)
	rand.Read(nonces[:32])
	if _, err = conn.Write(append([]byte(id), nonces[:32]...)); err != nil {
		return err
	}
	var proof [32]byte
	if _, err = io.ReadFull(conn, nonces[32:]); err != nil {
		return errMCPAccess
	}
	if _, err = io.ReadFull(conn, proof[:]); err != nil || !hmac.Equal(proof[:], mcpProof(token, "desktop", nonces)) {
		return errMCPAccess
	}
	if _, err = conn.Write(mcpProof(token, "bridge", nonces)); err != nil {
		return err
	}
	_ = conn.SetDeadline(time.Time{})
	go func() { _, _ = io.Copy(conn, os.Stdin); _ = conn.Close() }()
	_, err = io.Copy(os.Stdout, conn)
	if errors.Is(err, net.ErrClosed) {
		return nil
	}
	return err
}

// End the session immediately on transport loss, even while the SDK waits
// for an in-flight approval or file operation to return.
type mcpSessionReader struct {
	net.Conn
	cancel context.CancelFunc
}

func (r mcpSessionReader) Read(p []byte) (int, error) {
	n, err := r.Conn.Read(p)
	if err != nil {
		r.cancel()
	}
	return n, err
}

func (s *DesktopMCPService) serveMCP(parent context.Context, conn net.Conn, specs []mcpSpec) {
	defer conn.Close()
	stop := context.AfterFunc(parent, func() { _ = conn.Close() })
	defer stop()
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	var hello [68]byte
	if _, err := io.ReadFull(conn, hello[:]); err != nil {
		return
	}
	id := string(hello[:36])
	if uuid.Validate(id) != nil {
		return
	}
	c, encrypted, err := s.client(id)
	if err != nil || c.state() != "idle" {
		return
	}
	token, err := decryptDesktopCredential(encrypted, "desktop_mcp_clients", id, "credential")
	if err != nil || token == "" {
		return
	}
	nonces := make([]byte, 64)
	copy(nonces, hello[36:])
	rand.Read(nonces[32:])
	if _, err = conn.Write(append(nonces[32:], mcpProof(token, "desktop", nonces)...)); err != nil {
		return
	}
	var proof [32]byte
	if _, err = io.ReadFull(conn, proof[:]); err != nil || !hmac.Equal(proof[:], mcpProof(token, "bridge", nonces)) {
		return
	}
	_ = conn.SetDeadline(time.Time{})
	s.mu.Lock()
	current, currentSecret, err := s.client(id)
	if err != nil || currentSecret != encrypted || current.state() != "idle" || parent.Err() != nil || s.stopped {
		s.mu.Unlock()
		return
	}
	ctx, cancel := mcpDeadline(parent, current)
	closeOnCancel := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer closeOnCancel()
	sess := &mcpSession{id: uuid.NewString(), client: current, cancel: cancel, grants: map[mcpGrant]bool{}}
	s.sessions[sess.id] = sess
	s.mu.Unlock()
	s.changed()
	defer func() { cancel(); s.mu.Lock(); delete(s.sessions, sess.id); s.mu.Unlock(); s.changed() }()
	server := mcp.NewServer(&mcp.Implementation{Name: "EasySSH Desktop", Version: desktopBundledVersion}, &mcp.ServerOptions{
		Instructions: "EasySSH Desktop uses the local computer's saved servers and credentials. SSH connections originate from this computer and can use its LAN or VPN. Use server IDs returned by this connection. If the user has both Web and Desktop and the intended target is ambiguous, clarify before making changes. Never automatically retry a state-changing operation through another connection after a failure or uncertain result.",
	})
	for _, spec := range specs {
		if current.PermissionMode == "read_only" && !spec.AllowedInReadOnly {
			continue
		}
		destructive := !spec.AllowedInReadOnly
		server.AddTool(&mcp.Tool{Name: spec.Name, Description: spec.Description, InputSchema: spec.parameters, Annotations: &mcp.ToolAnnotations{ReadOnlyHint: spec.AllowedInReadOnly, DestructiveHint: &destructive}}, func(call context.Context, req *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
			call, finish := context.WithCancel(call)
			defer finish()
			release := context.AfterFunc(ctx, finish)
			defer release()
			output, err := s.call(call, sess, spec, req.Params.Arguments)
			if err != nil {
				output = err.Error()
			}
			return &mcp.CallToolResult{IsError: err != nil, Content: []mcp.Content{&mcp.TextContent{Text: output}}}, nil
		})
	}
	_ = server.Run(ctx, &mcp.IOTransport{Reader: mcpSessionReader{conn, cancel}, Writer: conn, MaxLineLength: 2 << 20})
}
