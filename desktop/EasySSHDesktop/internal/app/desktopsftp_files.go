package app

import (
	"context"
	"errors"
	"fmt"
	"io"
	"path"
	"strings"

	"github.com/easyssh/shared/sftputil"
	"github.com/pkg/sftp"
)

const desktopSFTPMaxTextBytes = sftputil.MaxTextFileBytes

func (s *DesktopSFTPService) CreateDirectory(input DesktopSFTPPathInput) (info DesktopSFTPFileInfo, err error) {
	return s.CreateDirectoryContext(context.Background(), input)
}

func (s *DesktopSFTPService) CreateDirectoryContext(ctx context.Context, input DesktopSFTPPathInput) (info DesktopSFTPFileInfo, err error) {
	ctx, done, err := s.beginOperation(ctx)
	if err != nil {
		return info, err
	}
	defer done()
	remotePath, err := desktopSFTPMutationPath(input.Path)
	if err != nil {
		return info, err
	}
	ctx, taskID, cancel, err := s.beginFileMutation(ctx, desktopSFTPTaskMkdir, input.ServerID, remotePath, 0)
	if err != nil {
		return info, err
	}
	defer cancel()
	defer func() {
		successes, failures := 0, 0
		if err == nil {
			successes = 1
		} else {
			failures = 1
		}
		receipt, saveErr := s.finishFileMutation(ctx, taskID, err, successes, failures, 0, 0, map[string]any{"dest_path": remotePath, "refresh_error": info.RefreshError})
		err = errors.Join(err, saveErr)
		info.Operation = &receipt
	}()
	client, closer, err := s.openClientContext(ctx, input.ServerID)
	if err != nil {
		return info, err
	}
	defer closer()
	if err = ctx.Err(); err != nil {
		return info, err
	}
	if err = desktopSFTPMutationError(client.Mkdir(remotePath)); err != nil {
		return info, err
	}
	// A failed metadata refresh cannot undo a confirmed successful MKDIR.
	refreshed, refreshErr := desktopSFTPStat(client, remotePath)
	if refreshErr != nil {
		return DesktopSFTPFileInfo{Name: path.Base(remotePath), Path: remotePath, IsDir: true, MetadataUnavailable: true, RefreshError: refreshErr.Error()}, nil
	}
	return refreshed, nil
}

func (s *DesktopSFTPService) Rename(input DesktopSFTPRenameInput) (info DesktopSFTPFileInfo, err error) {
	ctx, done, err := s.beginOperation(context.Background())
	if err != nil {
		return info, err
	}
	defer done()
	oldPath, err := desktopSFTPMutationPath(input.OldPath)
	if err != nil {
		return info, err
	}
	newPath, err := desktopSFTPMutationPath(input.NewPath)
	if err != nil {
		return info, err
	}
	if oldPath == newPath {
		return info, errors.New("source and destination are identical")
	}
	ctx, taskID, cancel, err := s.beginFileMutation(ctx, desktopSFTPTaskRename, input.ServerID, oldPath, 0)
	if err != nil {
		return info, err
	}
	defer cancel()
	defer func() {
		successes, failures := 0, 0
		if err == nil {
			successes = 1
		} else {
			failures = 1
		}
		receipt, saveErr := s.finishFileMutation(ctx, taskID, err, successes, failures, 0, 0, map[string]any{"source_path": oldPath, "dest_path": newPath, "refresh_error": info.RefreshError})
		err = errors.Join(err, saveErr)
		info.Operation = &receipt
	}()
	client, closer, err := s.openClientContext(ctx, input.ServerID)
	if err != nil {
		return info, err
	}
	defer closer()
	if err = ctx.Err(); err != nil {
		return info, err
	}
	if err = desktopSFTPMutationError(client.Rename(oldPath, newPath)); err != nil {
		return info, err
	}
	refreshed, refreshErr := desktopSFTPStat(client, newPath)
	if refreshErr != nil {
		return DesktopSFTPFileInfo{Name: path.Base(newPath), Path: newPath, MetadataUnavailable: true, RefreshError: refreshErr.Error()}, nil
	}
	return refreshed, nil
}

func (s *DesktopSFTPService) ReadFile(input DesktopSFTPPathInput) (string, error) {
	return s.ReadFileContext(context.Background(), input)
}

func (s *DesktopSFTPService) ReadFileContext(ctx context.Context, input DesktopSFTPPathInput) (string, error) {
	ctx, done, operationErr := s.beginOperation(ctx)
	if operationErr != nil {
		return "", operationErr
	}
	defer done()
	ctx = desktopNonNilContext(ctx)
	remotePath := sftputil.NormalizePath(input.Path)
	client, closer, err := s.openClientContext(ctx, input.ServerID)
	if err != nil {
		return "", err
	}
	closer = desktopSFTPContextCloser(ctx, closer)
	defer closer()

	if err := ctx.Err(); err != nil {
		return "", err
	}
	info, err := client.Stat(remotePath)
	if err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return "", ctxErr
		}
		return "", err
	}
	if info.IsDir() {
		return "", errors.New("cannot read a directory")
	}
	if info.Size() > desktopSFTPMaxTextBytes {
		return "", fmt.Errorf("file is too large to edit: %d bytes", info.Size())
	}

	file, err := client.Open(remotePath)
	if err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return "", ctxErr
		}
		return "", err
	}
	defer file.Close()

	content, err := io.ReadAll(io.LimitReader(file, desktopSFTPMaxTextBytes+1))
	if err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return "", ctxErr
		}
		return "", err
	}
	if len(content) > desktopSFTPMaxTextBytes {
		return "", fmt.Errorf("file is too large to edit: %d bytes", len(content))
	}

	return string(content), nil
}

func (s *DesktopSFTPService) WriteFile(input DesktopSFTPWriteFileInput) (info DesktopSFTPFileInfo, err error) {
	return s.WriteFileContext(context.Background(), input)
}

func (s *DesktopSFTPService) WriteFileContext(ctx context.Context, input DesktopSFTPWriteFileInput) (info DesktopSFTPFileInfo, err error) {
	ctx, done, err := s.beginOperation(ctx)
	if err != nil {
		return info, err
	}
	defer done()
	remotePath, err := desktopSFTPMutationPath(input.Path)
	if err != nil {
		return info, err
	}
	if len(input.Content) > desktopSFTPMaxTextBytes {
		return info, errors.New("file exceeds text write limit")
	}
	ctx, taskID, cancel, err := s.beginFileMutation(ctx, desktopSFTPTaskWrite, input.ServerID, remotePath, int64(len(input.Content)))
	if err != nil {
		return info, err
	}
	defer cancel()
	var processed int64
	defer func() {
		successes, failures := 0, 0
		if err == nil {
			successes = 1
		} else {
			failures = 1
		}
		receipt, saveErr := s.finishFileMutation(ctx, taskID, err, successes, failures, processed, int64(len(input.Content)), map[string]any{"dest_path": remotePath, "bytes_total": len(input.Content), "bytes_processed": processed})
		err = errors.Join(err, saveErr)
		info.Operation = &receipt
	}()
	client, closer, err := s.openClientContext(ctx, input.ServerID)
	if err != nil {
		return info, err
	}
	defer closer()
	return writeDesktopSFTPCommit(ctx, client, remotePath, 0600, !input.CreateOnly, func(file *sftp.File) error {
		var copyErr error
		processed, copyErr = io.Copy(file, strings.NewReader(input.Content))
		return copyErr
	})
}

func (s *DesktopSFTPService) Chmod(input DesktopSFTPChmodInput) (result DesktopSFTPChangeResult, err error) {
	ctx, done, err := s.beginOperation(context.Background())
	if err != nil {
		return result, err
	}
	defer done()
	remotePath, err := desktopSFTPMutationPath(input.Path)
	if err != nil {
		return result, err
	}
	mode, err := sftputil.ParsePermissionMode(input.Mode)
	if err != nil {
		return result, fmt.Errorf("invalid chmod mode: %w", err)
	}
	ctx, taskID, cancel, err := s.beginFileMutation(ctx, desktopSFTPTaskChmod, input.ServerID, remotePath, 0)
	if err != nil {
		return result, err
	}
	defer cancel()
	defer func() {
		successes, failures := 0, 0
		if err == nil {
			successes = 1
		} else {
			failures = 1
		}
		var saveErr error
		result, saveErr = s.finishFileMutation(ctx, taskID, err, successes, failures, 0, 0, map[string]any{"source_path": remotePath, "mode": input.Mode})
		err = errors.Join(err, saveErr)
	}()
	client, closer, err := s.openClientContext(ctx, input.ServerID)
	if err != nil {
		return result, err
	}
	defer closer()
	if err = ctx.Err(); err != nil {
		return result, err
	}
	return result, desktopSFTPMutationError(client.Chmod(remotePath, mode))
}
