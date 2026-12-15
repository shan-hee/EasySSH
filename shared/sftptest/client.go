// Package sftptest provides in-process SFTP fixtures shared across the three
// Go modules. No credentials, TCP ports or SSH hosts are involved.
package sftptest

import (
	"net"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/pkg/sftp"
)

// Remote and Local translate only fixture paths. Remote SFTP paths always
// use slashes, including /C:/... for the Windows filesystem-backed test server.
func Remote(local string) string {
	remote := filepath.ToSlash(local)
	if !path.IsAbs(remote) {
		remote = "/" + remote
	}
	return remote
}
func Local(remote string) string {
	if filepath.VolumeName(strings.TrimPrefix(remote, "/")) != "" {
		remote = strings.TrimPrefix(remote, "/")
	}
	return filepath.FromSlash(remote)
}

// NativeMode describes how a local filesystem represents a requested Unix
// mode. Go's Windows files expose the read-only bit, not POSIX group/other bits.
func NativeMode(mode os.FileMode, dir bool) os.FileMode {
	if runtime.GOOS != "windows" {
		return mode.Perm()
	}
	var result os.FileMode = 0444
	if mode&0200 != 0 {
		result |= 0222
	}
	if dir {
		result |= 0111
	}
	return result
}

// LocalClient serves files created by the caller in t.TempDir.
func LocalClient(t testing.TB) *sftp.Client {
	t.Helper()
	return connect(t, false)
}

// MemoryClient supports real SFTP link operations even on hosts where the OS
// restricts symlink creation. It is not a replacement for local mode tests.
func MemoryClient(t testing.TB) *sftp.Client {
	t.Helper()
	return connect(t, true)
}

func connect(t testing.TB, memory bool) *sftp.Client {
	t.Helper()
	clientConn, serverConn := net.Pipe()
	var server interface {
		Serve() error
		Close() error
	}
	if memory {
		server = sftp.NewRequestServer(serverConn, sftp.InMemHandler())
	} else {
		local, err := sftp.NewServer(serverConn)
		if err != nil {
			_ = clientConn.Close()
			_ = serverConn.Close()
			t.Fatal(err)
		}
		server = local
	}
	done := make(chan struct{})
	go func() { defer close(done); _ = server.Serve() }()
	t.Cleanup(func() { _ = clientConn.Close(); _ = server.Close(); _ = serverConn.Close(); <-done })
	client, err := sftp.NewClientPipe(clientConn, clientConn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = client.Close() })
	return client
}
