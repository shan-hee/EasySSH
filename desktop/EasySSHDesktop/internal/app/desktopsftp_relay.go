package app

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"strings"

	"github.com/easyssh/shared/sftputil"
	"github.com/pkg/sftp"
)

func (s *DesktopSFTPService) uploadStream(parent context.Context, serverID, remoteDir, fileName, requestedTaskID string, size int64, source io.ReadCloser) (info DesktopSFTPFileInfo, err error) {
	ctx, done, err := s.beginOperation(parent)
	if err != nil {
		return info, err
	}
	defer done()
	if err := ctx.Err(); err != nil {
		return info, err
	}
	remotePath := sftputil.JoinPath(remoteDir, fileName)
	taskID, err := s.createTransferTask(ctx, requestedTaskID, size, desktopTransferIntent{Kind: desktopSFTPTaskUpload, FileName: fileName, TargetServerID: serverID, SourcePaths: []string{fileName}, TargetPath: remotePath, ResultPath: remotePath})
	if err != nil {
		return info, err
	}
	ctx, cancel := s.bindTaskContext(ctx, taskID)
	defer cancel()
	stop := sftputil.CloseOnCancel(ctx, source.Close)
	defer stop()
	defer func() {
		err = desktopSFTPOperationError(ctx, err)
		if err != nil {
			err = errors.Join(err, s.failTask(taskID, err))
		} else {
			err = s.completeTask(taskID, "Upload completed")
		}
	}()
	return s.writeUploadStream(ctx, taskID, serverID, remotePath, source, size, nil)
}

func (s *DesktopSFTPService) DirectTransfer(input DesktopSFTPDirectTransferInput) (result DesktopSFTPDirectTransferResult, err error) {
	ctx, done, operationErr := s.beginOperation(context.Background())
	if operationErr != nil {
		return DesktopSFTPDirectTransferResult{}, operationErr
	}
	defer done()
	sourceServerID := strings.TrimSpace(input.SourceServerID)
	targetServerID := strings.TrimSpace(input.TargetServerID)
	if sourceServerID == "" {
		return DesktopSFTPDirectTransferResult{}, errors.New("source server id is required")
	}
	if targetServerID == "" {
		return DesktopSFTPDirectTransferResult{}, errors.New("target server id is required")
	}

	selection, err := normalizeDesktopTransferSelection([]string{input.SourcePath}, nil, false)
	if err != nil {
		return result, err
	}
	if !path.IsAbs(input.TargetPath) || len(input.TargetPath) > 4096 || strings.ContainsAny(input.TargetPath, "\\\x00") {
		return result, errors.New("target must be an absolute directory")
	}
	limits, err := s.GetTransferLimits()
	if err != nil {
		return result, err
	}
	sourcePath, targetPath := selection.Paths[0], path.Clean(input.TargetPath)
	if sourceServerID == targetServerID {
		return DesktopSFTPDirectTransferResult{}, errors.New("cannot transfer between the same server")
	}
	taskID := ""
	var totalBytes int64
	var totalFiles int
	var resultPath string
	var stats desktopSFTPTransferStats
	defer func() {
		detail := map[string]any{"task_id": taskID,
			"source_path":      sourcePath,
			"dest_path":        resultPath,
			"file_name":        path.Base(sourcePath),
			"bytes_total":      totalBytes,
			"bytes_completed":  stats.BytesCopied,
			"files_copied":     stats.FilesCopied,
			"source_server_id": sourceServerID,
			"target_server_id": targetServerID,
		}
		if err != nil {
			detail["error"] = err.Error()
		}
		s.recordSFTPTaskDetail(taskID, detail)
		if taskID != "" {
			if err != nil {
				failures := 1
				if errors.Is(err, context.Canceled) || errors.Is(err, errDesktopSFTPTaskCancelled) || errors.Is(err, errDesktopSFTPCommitUnknown) {
					failures = 0
				}
				err = errors.Join(err, s.failTaskOutcome(taskID, err, stats.FilesCopied, failures, stats.BytesCopied))
			} else {
				err = s.completeTaskOutcome(taskID, "succeeded", result.Message, stats.FilesCopied, 0)
			}
		}
		if err != nil {
			result.Success = false
		}
	}()

	taskID, err = s.createTransferTask(ctx, input.TaskID, 0, desktopTransferIntent{Kind: desktopSFTPTaskTransfer, FileName: path.Base(sourcePath), SourceServerID: sourceServerID, TargetServerID: targetServerID, SourcePaths: []string{sourcePath}, TargetPath: targetPath})
	if err != nil {
		return DesktopSFTPDirectTransferResult{}, err
	}
	ctx, cancelTask := s.bindTaskContext(ctx, taskID)
	defer func() {
		if err != nil {
			err = desktopSFTPOperationError(ctx, err)
		}
		cancelTask()
	}()
	err = s.startTask(taskID, "transferring", 0)
	if err != nil {
		return DesktopSFTPDirectTransferResult{}, err
	}

	sourceClient, sourceCloser, err := s.openClientForTransfer(ctx, sourceServerID, input.SourceCredential)
	if err != nil {
		return DesktopSFTPDirectTransferResult{}, fmt.Errorf("failed to connect source server: %w", err)
	}
	defer sourceCloser()

	targetClient, targetCloser, err := s.openClientForTransfer(ctx, targetServerID, input.TargetCredential)
	if err != nil {
		return DesktopSFTPDirectTransferResult{}, fmt.Errorf("failed to connect target server: %w", err)
	}
	defer targetCloser()

	plan, err := planDesktopTransfer(ctx, sourceClient, selection, limits)
	if err != nil {
		return result, err
	}
	totalBytes, totalFiles = plan.Bytes, plan.Files
	err = s.updateTaskProgress(taskID, 0, totalBytes, "stream")
	if err != nil {
		return DesktopSFTPDirectTransferResult{}, err
	}

	resultPath, err = desktopRelayDestination(ctx, targetClient, targetPath, path.Base(sourcePath), limits.MaxEntries)
	if err != nil {
		return result, err
	}
	if err = s.prepareTransferDestination(taskID, resultPath, totalBytes, totalFiles); err != nil {
		return result, err
	}
	stats, err = copyDesktopSFTPPlan(ctx, sourceClient, targetClient, plan, resultPath, func() bool {
		return s.isTaskCancelled(taskID)
	}, func(copied int64) error {
		return s.updateTaskProgress(taskID, copied, totalBytes, "stream")
	}, func(committed desktopSFTPTransferStats) error { return s.recordTransferCommit(taskID, committed) })
	if err != nil {
		return DesktopSFTPDirectTransferResult{}, err
	}

	message := fmt.Sprintf("Transfer completed: %d file(s), %d byte(s) copied", stats.FilesCopied, stats.BytesCopied)
	return DesktopSFTPDirectTransferResult{
		Success: true,
		TaskID:  taskID,
		Message: message,
	}, nil
}

type desktopSFTPTransferStats struct {
	FilesCopied int
	BytesCopied int64
}

type desktopSFTPProgressCallback func(copied int64) error

type desktopSFTPCancelCheck func() bool

func copyDesktopSFTPPlan(ctx context.Context, sourceClient, targetClient *sftp.Client, plan desktopTransferPlan, targetPath string, isCancelled desktopSFTPCancelCheck, onProgress desktopSFTPProgressCallback, onCommit func(desktopSFTPTransferStats) error) (desktopSFTPTransferStats, error) {
	var stats desktopSFTPTransferStats
	if len(plan.Entries) == 0 {
		return stats, errors.New("empty relay selection")
	}
	root := plan.Entries[0].Name
	for _, entry := range plan.Entries {
		if err := ctx.Err(); err != nil {
			return stats, err
		}
		if isCancelled != nil && isCancelled() {
			return stats, errDesktopSFTPTaskCancelled
		}
		if entry.Name != root && !strings.HasPrefix(entry.Name, root+"/") {
			return stats, errors.New("relay requires a single root")
		}
		destination := path.Join(targetPath, entry.Relative)
		if entry.Info.IsDir() {
			if err := targetClient.Mkdir(destination); err != nil {
				return stats, desktopSFTPMutationError(err)
			}
			continue
		}
		if err := copyDesktopSFTPFile(ctx, sourceClient, targetClient, entry.Remote, destination, entry.Info, &stats, isCancelled, onProgress, onCommit); err != nil {
			return stats, err
		}
	}
	return stats, nil
}

func copyDesktopSFTPFile(
	ctx context.Context,
	sourceClient *sftp.Client,
	targetClient *sftp.Client,
	sourcePath string,
	targetPath string,
	sourceInfo os.FileInfo,
	stats *desktopSFTPTransferStats,
	isCancelled desktopSFTPCancelCheck,
	onProgress desktopSFTPProgressCallback,
	onCommit func(desktopSFTPTransferStats) error,
) error {
	if isCancelled != nil && isCancelled() {
		return errDesktopSFTPTaskCancelled
	}
	remoteFile, err := sourceClient.Open(sourcePath)
	if err != nil {
		return fmt.Errorf("failed to open source file: %w", err)
	}
	defer remoteFile.Close()

	var copied int64
	_, err = writeDesktopSFTPCommit(ctx, targetClient, targetPath, sourceInfo.Mode().Perm(), false, func(targetFile *sftp.File) error {
		writer := newDesktopSFTPProgressWriter(targetFile, sourceInfo.Size(), func(loaded int64, _ int64) error {
			if isCancelled != nil && isCancelled() {
				return errDesktopSFTPTaskCancelled
			}
			if onProgress != nil {
				return onProgress(stats.BytesCopied + loaded)
			}
			return nil
		})
		var copyErr error
		copied, copyErr = copyDesktopSFTPExact(writer, remoteFile, sourceInfo)
		return copyErr
	})
	if err != nil {
		return err
	}

	stats.FilesCopied++
	stats.BytesCopied += copied
	if onCommit != nil {
		return onCommit(*stats)
	}
	return nil
}

type desktopSFTPProgressWriter struct {
	writer     io.Writer
	total      int64
	loaded     int64
	onProgress func(loaded int64, total int64) error
}

func newDesktopSFTPProgressWriter(writer io.Writer, total int64, onProgress func(loaded int64, total int64) error) io.Writer {
	return &desktopSFTPProgressWriter{
		writer:     writer,
		total:      total,
		onProgress: onProgress,
	}
}

func (w *desktopSFTPProgressWriter) Write(p []byte) (int, error) {
	n, err := w.writer.Write(p)
	if n > 0 {
		w.loaded += int64(n)
		if w.onProgress != nil {
			if progressErr := w.onProgress(w.loaded, w.total); progressErr != nil {
				return n, progressErr
			}
		}
	}
	return n, err
}
