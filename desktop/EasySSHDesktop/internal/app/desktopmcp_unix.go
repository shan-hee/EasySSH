//go:build !windows

package app

import (
	"context"
	"errors"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"syscall"
)

func mcpSocket() (string, error) {
	dir := filepath.Join("/tmp", "easyssh-mcp-"+strconv.Itoa(os.Getuid()))
	if err := os.Mkdir(dir, 0700); err != nil && !os.IsExist(err) {
		return "", err
	}
	st, err := os.Lstat(dir)
	if err != nil {
		return "", err
	}
	if !st.IsDir() || st.Mode().Perm()&0077 != 0 || st.Sys().(*syscall.Stat_t).Uid != uint32(os.Getuid()) {
		return "", errors.New("unsafe MCP runtime directory")
	}
	return filepath.Join(dir, "desktop.sock"), nil
}

func listenMCP() (net.Listener, error) {
	path, err := mcpSocket()
	if err != nil {
		return nil, err
	}
	if st, e := os.Lstat(path); e == nil && st.Mode()&os.ModeSocket != 0 {
		if c, e := net.Dial("unix", path); e == nil {
			c.Close()
			return nil, errors.New("MCP socket is in use")
		} else if errors.Is(e, syscall.ECONNREFUSED) {
			if err = os.Remove(path); err != nil {
				return nil, err
			}
		}
	}
	return net.Listen("unix", path)
}

func dialMCP(ctx context.Context) (net.Conn, error) {
	path, err := mcpSocket()
	if err != nil {
		return nil, err
	}
	return (&net.Dialer{}).DialContext(ctx, "unix", path)
}
