package app

import (
	"context"
	"net"
	"os/user"

	"github.com/Microsoft/go-winio"
)

func listenMCP() (net.Listener, error) {
	u, err := user.Current()
	if err != nil {
		return nil, err
	}
	return winio.ListenPipe(`\\.\pipe\EasySSH-MCP-`+u.Uid, &winio.PipeConfig{
		SecurityDescriptor: "D:P(A;;GA;;;" + u.Uid + ")",
	})
}

func dialMCP(ctx context.Context) (net.Conn, error) {
	u, err := user.Current()
	if err != nil {
		return nil, err
	}
	return winio.DialPipeContext(ctx, `\\.\pipe\EasySSH-MCP-`+u.Uid)
}
