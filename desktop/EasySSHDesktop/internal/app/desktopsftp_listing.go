package app

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/easyssh/shared/sftputil"
	"github.com/pkg/sftp"
)

func (s *DesktopSFTPService) ListDirectory(input DesktopSFTPPathInput) (DesktopSFTPDirectoryListResult, error) {
	return s.ListDirectoryContext(context.Background(), input)
}

func (s *DesktopSFTPService) ListDirectoryContext(ctx context.Context, input DesktopSFTPPathInput) (DesktopSFTPDirectoryListResult, error) {
	ctx, done, operationErr := s.beginOperation(ctx)
	if operationErr != nil {
		return DesktopSFTPDirectoryListResult{}, operationErr
	}
	defer done()
	ctx = desktopNonNilContext(ctx)
	remotePath := sftputil.NormalizePath(input.Path)
	client, closer, err := s.openDirectoryClientContext(ctx, input.ServerID)
	if err != nil {
		return DesktopSFTPDirectoryListResult{}, err
	}
	defer closer()
	stop := sftputil.CloseOnCancel(ctx, client.Close)
	defer stop()

	if err := ctx.Err(); err != nil {
		return DesktopSFTPDirectoryListResult{}, err
	}
	inputPath := input.Path
	if inputPath == "~" || strings.HasPrefix(inputPath, "~/") {
		remotePath, err = client.RealPath(".")
		if err != nil {
			return DesktopSFTPDirectoryListResult{}, err
		}
		remotePath = sftputil.NormalizePath(remotePath + strings.TrimPrefix(inputPath, "~"))
	}
	entries, err := client.ReadDir(remotePath)
	if err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return DesktopSFTPDirectoryListResult{}, ctxErr
		}
		return DesktopSFTPDirectoryListResult{}, fmt.Errorf("failed to read directory: %w", err)
	}

	files := make([]DesktopSFTPFileInfo, 0, len(entries))
	for _, entry := range entries {
		name := entry.Name()
		if name == "." || name == ".." {
			continue
		}

		fullPath := sftputil.JoinPath(remotePath, name)
		// Link targets are loaded by GetFileInfo when needed.
		files = append(files, desktopSFTPFileInfoFromFileInfo(fullPath, entry, ""))
	}

	return DesktopSFTPDirectoryListResult{
		Path:    remotePath,
		Parent:  sftputil.ParentPath(remotePath),
		Files:   files,
		CanRead: true,
	}, nil
}

func (s *DesktopSFTPService) GetFileInfo(input DesktopSFTPPathInput) (DesktopSFTPFileInfo, error) {
	ctx, done, operationErr := s.beginOperation(context.Background())
	if operationErr != nil {
		return DesktopSFTPFileInfo{}, operationErr
	}
	defer done()
	remotePath := sftputil.NormalizePath(input.Path)
	client, closer, err := s.openClientContext(ctx, input.ServerID)
	if err != nil {
		return DesktopSFTPFileInfo{}, err
	}
	defer closer()

	return desktopSFTPStat(client, remotePath)
}

func (s *DesktopSFTPService) GetDiskUsage(input DesktopSFTPPathInput) (DesktopSFTPDiskUsageResult, error) {
	ctx, done, operationErr := s.beginOperation(context.Background())
	if operationErr != nil {
		return DesktopSFTPDiskUsageResult{}, operationErr
	}
	defer done()
	remotePath := sftputil.NormalizePath(input.Path)
	client, closer, err := s.openClientContext(ctx, input.ServerID)
	if err != nil {
		return DesktopSFTPDiskUsageResult{}, err
	}
	defer closer()

	stat, err := client.StatVFS(remotePath)
	if err != nil {
		return DesktopSFTPDiskUsageResult{}, err
	}

	usage, err := sftputil.FilesystemUsage(remotePath, stat.Blocks, stat.Bfree, stat.Bavail, stat.Frsize)
	if err != nil {
		return DesktopSFTPDiskUsageResult{}, err
	}
	if usage.Total > uint64(^uint64(0)>>1) {
		return DesktopSFTPDiskUsageResult{}, errors.New("filesystem size exceeds supported range")
	}
	return DesktopSFTPDiskUsageResult{Path: usage.Path, Total: int64(usage.Total), Used: int64(usage.Used), Available: int64(usage.Available), UsagePercent: usage.UsedPercent}, nil
}

func desktopSFTPStat(client *sftp.Client, remotePath string) (DesktopSFTPFileInfo, error) {
	info, err := client.Lstat(remotePath)
	if err != nil {
		return DesktopSFTPFileInfo{}, err
	}

	linkTarget := ""
	if info.Mode()&os.ModeSymlink != 0 {
		if target, readErr := client.ReadLink(remotePath); readErr == nil {
			linkTarget = target
		}
	}

	return desktopSFTPFileInfoFromFileInfo(remotePath, info, linkTarget), nil
}

func desktopSFTPFileInfoFromFileInfo(remotePath string, info os.FileInfo, linkTarget string) DesktopSFTPFileInfo {
	mode := info.Mode()
	return DesktopSFTPFileInfo{
		Name:       info.Name(),
		Path:       sftputil.NormalizePath(remotePath),
		Size:       info.Size(),
		Mode:       uint32(mode.Perm()),
		ModTime:    info.ModTime().UTC().Format(time.RFC3339Nano),
		IsDir:      info.IsDir(),
		IsLink:     mode&os.ModeSymlink != 0,
		LinkTarget: linkTarget,
		Permission: sftputil.PermissionString(mode),
	}
}
