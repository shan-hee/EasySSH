package app

import (
	"context"
	"errors"

	"github.com/easyssh/shared/transferplan"
	"github.com/pkg/sftp"
)

func desktopRelayDestination(ctx context.Context, client *sftp.Client, directory, name string, limit int) (string, error) {
	info, err := client.Lstat(directory)
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", errors.New("relay target must be an existing directory")
	}
	return transferplan.AvailablePath(ctx, client, directory, name, limit)
}
