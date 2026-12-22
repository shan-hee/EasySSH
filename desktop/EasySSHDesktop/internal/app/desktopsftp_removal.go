package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/easyssh/shared/protocol"
	"github.com/easyssh/shared/sftputil"
)

func (s *DesktopSFTPService) Delete(input DesktopSFTPPathInput) (snapshot DesktopSFTPFileInfo, err error) {
	return s.DeleteContext(context.Background(), input)
}

func (s *DesktopSFTPService) DeleteContext(ctx context.Context, input DesktopSFTPPathInput) (snapshot DesktopSFTPFileInfo, err error) {
	ctx, done, err := s.beginOperation(ctx)
	if err != nil {
		return snapshot, err
	}
	defer done()
	paths, err := normalizeDesktopSFTPDeletePaths([]string{input.Path})
	if err != nil {
		return snapshot, err
	}
	remotePath := paths[0]
	ctx, taskID, cancel, err := s.beginFileMutation(ctx, desktopSFTPTaskDeleteEntry, input.ServerID, remotePath, 1)
	if err != nil {
		return snapshot, err
	}
	defer cancel()
	var effects DesktopSFTPDeleteEffects
	defer func() {
		successes, failures := 0, 0
		if err == nil {
			successes = 1
		} else {
			failures = 1
		}
		receipt, saveErr := s.finishFileMutation(ctx, taskID, err, successes, failures, 0, 0, map[string]any{"source_path": remotePath, "effects": effects})
		err = errors.Join(err, saveErr)
		snapshot.Operation = &receipt
	}()
	client, closer, err := s.openClientContext(ctx, input.ServerID)
	if err != nil {
		return snapshot, err
	}
	defer closer()
	if err = ctx.Err(); err != nil {
		return snapshot, err
	}
	info, err := client.Lstat(remotePath)
	if err != nil {
		return snapshot, err
	}
	snapshot = desktopSFTPFileInfoFromFileInfo(remotePath, info, "")
	if info.IsDir() && info.Mode()&os.ModeSymlink == 0 {
		return snapshot, errors.New("directory deletion must use DeletePaths")
	}
	err = removeDesktopSFTPEntry(ctx, client, remotePath, info, &effects)
	return snapshot, err
}

func (s *DesktopSFTPService) BatchDelete(input DesktopSFTPBatchDeleteInput) (result DesktopSFTPBatchDeleteResult, err error) {
	return s.deleteBatchContext(context.Background(), input, false)
}

func (s *DesktopSFTPService) deleteBatchContext(parent context.Context, input DesktopSFTPBatchDeleteInput, recursive bool) (result DesktopSFTPBatchDeleteResult, err error) {
	ctx, done, err := s.beginOperation(parent)
	if err != nil {
		return result, err
	}
	defer done()
	paths, err := normalizeDesktopSFTPDeletePaths(input.Paths)
	if err != nil {
		return result, err
	}
	input.Paths = paths
	kind := desktopSFTPTaskDeleteEntry
	if recursive {
		kind = desktopSFTPTaskDelete
	}
	ctx, taskID, cancel, err := s.beginFileMutation(ctx, kind, input.ServerID, strings.Join(paths, ","), int64(len(paths)))
	if err != nil {
		return result, err
	}
	defer cancel()
	defer func() {
		receipt, saveErr := s.finishFileMutation(ctx, taskID, err, len(result.Success), len(result.Failed), 0, 0, desktopSFTPDeleteDetails(paths, result, err))
		err = errors.Join(err, saveErr)
		result.Operation = &receipt
	}()
	return s.batchDelete(ctx, input, recursive, taskID)
}

func (s *DesktopSFTPService) batchDelete(ctx context.Context, input DesktopSFTPBatchDeleteInput, allowRecursive bool, taskID string) (result DesktopSFTPBatchDeleteResult, err error) {
	normalizedPaths, err := normalizeDesktopSFTPDeletePaths(input.Paths)
	if err != nil {
		return result, err
	}

	result = DesktopSFTPBatchDeleteResult{Success: []string{}, Failed: []DesktopSFTPBatchOperationError{}, Total: len(normalizedPaths)}
	defer func() { s.recordSFTPTaskDetail(taskID, desktopSFTPDeleteDetails(normalizedPaths, result, err)) }()

	client, closer, err := s.openClientContext(ctx, input.ServerID)
	if err != nil {
		return result, err
	}
	defer closer()
	return s.deletePathsOnClient(ctx, client, normalizedPaths, allowRecursive, taskID)
}

func (s *DesktopSFTPService) DeletePaths(input DesktopSFTPBatchDeleteInput) (protocol.SFTPDeletePathsResult, error) {
	normalizedPaths, err := normalizeDesktopSFTPDeletePaths(input.Paths)
	if err != nil {
		return protocol.SFTPDeletePathsResult{}, err
	}

	input.Paths = normalizedPaths
	taskID, err := s.enqueueRecursiveDelete(input, "", 1)
	if err != nil {
		return protocol.SFTPDeletePathsResult{}, err
	}
	return protocol.SFTPDeletePathsResult{Mode: "recursive_task", DeletedPaths: []string{}, TaskID: taskID}, nil
}

func (s *DesktopSFTPService) enqueueRecursiveDelete(input DesktopSFTPBatchDeleteInput, retryOfID string, attempt int) (string, error) {
	if s.taskCenter == nil {
		return "", errors.New("task center is required for recursive deletion")
	}
	ctx, done, err := s.beginOperation(context.Background())
	if err != nil {
		return "", err
	}
	launched := false
	defer func() {
		if !launched {
			done()
		}
	}()
	taskID, err := s.createTask(desktopSFTPTaskDelete, "", fmt.Sprintf("%d items", len(input.Paths)), int64(len(input.Paths)), input.ServerID, strings.Join(input.Paths, ","), retryOfID, attempt)
	if err != nil {
		return "", err
	}
	if s.taskCenter != nil {
		if err := s.taskCenter.setPayload(taskID, input); err != nil {
			s.failTask(taskID, err)
			return "", err
		}
	}
	ctx, cancelTask := s.bindTaskContext(ctx, taskID)
	launched = true
	go func() {
		defer done()
		defer cancelTask()
		if err := s.startTask(taskID, "running", int64(len(input.Paths))); err != nil {
			s.failTask(taskID, err)
			return
		}
		result, err := s.batchDelete(ctx, input, true, taskID)
		err = desktopSFTPOperationError(ctx, err)
		if errors.Is(err, errDesktopSFTPDeleteUnknown) || errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) || errors.Is(err, errDesktopSFTPTaskCancelled) {
			s.failTaskOutcome(taskID, err, len(result.Success), len(result.Failed), 0)
			return
		}
		if err != nil || len(result.Failed) == len(input.Paths) {
			if err == nil {
				err = errors.New("all paths failed to delete")
			}
			if result.Effects.FilesRemoved+result.Effects.DirectoriesRemoved > 0 {
				s.settleTask(taskID, "partial_success", err.Error(), "delete_partial", len(result.Success), len(result.Failed), 0)
			} else {
				s.failTaskOutcome(taskID, err, len(result.Success), len(result.Failed), 0)
			}
			return
		}
		status := "succeeded"
		if len(result.Failed) > 0 {
			status = "partial_success"
		}
		s.completeTaskOutcome(taskID, status, fmt.Sprintf("成功 %d，失败 %d", len(result.Success), len(result.Failed)), len(result.Success), len(result.Failed))
	}()
	return taskID, nil
}

func (s *DesktopSFTPService) RetryDesktopTask(run DesktopTaskRun) (string, error) {
	if run.TaskType != "sftp_recursive_delete" {
		return "", errors.New("task type is not retryable")
	}
	var input DesktopSFTPBatchDeleteInput
	if err := json.Unmarshal([]byte(run.PayloadJSON), &input); err != nil {
		return "", err
	}
	paths, err := normalizeDesktopSFTPDeletePaths(input.Paths)
	if err != nil {
		return "", err
	}
	input.Paths = paths
	return s.enqueueRecursiveDelete(input, run.ID, run.Attempt+1)
}

func normalizeDesktopSFTPDeletePaths(paths []string) ([]string, error) {
	if len(paths) == 0 {
		return nil, errors.New("paths are required")
	}
	if len(paths) > 100 {
		return nil, errors.New("at most 100 paths can be deleted at once")
	}
	normalized := make([]string, 0, len(paths))
	seen := make(map[string]struct{}, len(paths))
	for _, remotePath := range paths {
		var err error
		remotePath, err = sftputil.ValidateDeletePath(remotePath)
		if err != nil {
			return nil, err
		}
		if _, exists := seen[remotePath]; exists {
			continue
		}
		seen[remotePath] = struct{}{}
		normalized = append(normalized, remotePath)
	}
	return normalized, nil
}
