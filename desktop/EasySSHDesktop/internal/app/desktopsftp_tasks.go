package app

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/easyssh/shared/activitystats"
	"github.com/google/uuid"
)

const desktopSFTPTaskCenterProgressInterval = 500 * time.Millisecond

type desktopSFTPTaskStatus struct {
	ID         string `json:"id"`
	Type       string `json:"type,omitempty"`
	FileName   string `json:"file_name"`
	FileSize   int64  `json:"file_size"`
	ServerID   string `json:"server_id,omitempty"`
	RemotePath string `json:"remote_path,omitempty"`
	Status     string `json:"status"`
	Stage      string `json:"stage,omitempty"`
	Progress   int    `json:"progress"`
	Loaded     int64  `json:"loaded"`
	Total      int64  `json:"total"`
	SpeedBps   int64  `json:"speed_bps"`
	Message    string `json:"message,omitempty"`
	Error      string `json:"error,omitempty"`
	CreatedAt  string `json:"created_at"`
	StartedAt  string `json:"started_at,omitempty"`
	UpdatedAt  string `json:"updated_at"`
	EndedAt    string `json:"ended_at,omitempty"`
}

type desktopSFTPTaskKind string

const (
	desktopSFTPTaskUpload      desktopSFTPTaskKind = "upload"
	desktopSFTPTaskDownload    desktopSFTPTaskKind = "download"
	desktopSFTPTaskTransfer    desktopSFTPTaskKind = "transfer"
	desktopSFTPTaskDelete      desktopSFTPTaskKind = "delete"
	desktopSFTPTaskDeleteEntry desktopSFTPTaskKind = "delete_entry"
	desktopSFTPTaskMkdir       desktopSFTPTaskKind = "mkdir"
	desktopSFTPTaskRename      desktopSFTPTaskKind = "rename"
	desktopSFTPTaskChmod       desktopSFTPTaskKind = "chmod"
	desktopSFTPTaskWrite       desktopSFTPTaskKind = "write"
)

var errDesktopSFTPTaskCancelled = errors.New("transfer cancelled")

type desktopSFTPTask struct {
	desktopSFTPTaskStatus
	kind                desktopSFTPTaskKind
	createdAt           time.Time
	startedAt           time.Time
	endedAt             time.Time
	cancelled           bool
	cancel              context.CancelFunc
	committedFiles      int
	detailJSON          string
	settling            bool
	taskCenterUpdatedAt time.Time
}

// desktopFileTasks protects in-memory progress independently of SSH leases.
// Admission and publishing a pending task happen under the same lock.
type desktopFileTasks struct {
	taskMu sync.Mutex
	tasks  map[string]*desktopSFTPTask
}

const desktopFileTaskCapacity = 128

func (s *desktopFileTasks) admitLocked(now time.Time, taskID string) error {
	if s.tasks == nil {
		s.tasks = make(map[string]*desktopSFTPTask)
	}
	s.pruneSettledTasksLocked(now)
	if s.tasks[taskID] != nil {
		return errors.New("task already exists")
	}
	if len(s.tasks) < desktopFileTaskCapacity {
		return nil
	}
	oldestID := ""
	var oldestTime time.Time
	for id, task := range s.tasks {
		if task.EndedAt != "" && !task.settling && (oldestID == "" || task.endedAt.Before(oldestTime)) {
			oldestID, oldestTime = id, task.endedAt
		}
	}
	if oldestID == "" {
		return errors.New("file task capacity reached")
	}
	delete(s.tasks, oldestID)
	return nil
}

func (s *DesktopSFTPService) createTask(kind desktopSFTPTaskKind, taskID string, fileName string, fileSize int64, serverID string, remotePath string, retryOfID string, attempt int, resources ...activitystats.Resource) (string, error) {
	return s.createTaskWithContext(context.Background(), kind, taskID, fileName, fileSize, serverID, remotePath, retryOfID, attempt, resources...)
}

func (s *DesktopSFTPService) createTaskWithContext(ctx context.Context, kind desktopSFTPTaskKind, taskID string, fileName string, fileSize int64, serverID string, remotePath string, retryOfID string, attempt int, resources ...activitystats.Resource) (string, error) {
	return s.createTaskWithIntent(ctx, kind, taskID, fileName, fileSize, serverID, remotePath, retryOfID, attempt, nil, resources...)
}

func (s *DesktopSFTPService) createTaskWithIntent(ctx context.Context, kind desktopSFTPTaskKind, taskID string, fileName string, fileSize int64, serverID string, remotePath string, retryOfID string, attempt int, intent *desktopTransferIntent, resources ...activitystats.Resource) (string, error) {
	serverID = strings.TrimSpace(serverID)
	if serverID == "" {
		return "", errors.New("server id is required")
	}
	taskID = strings.TrimSpace(taskID)
	if taskID == "" {
		taskID = uuid.NewString()
	}
	now := time.Now().UTC()
	s.taskMu.Lock()
	defer s.taskMu.Unlock()

	if err := s.admitLocked(now, taskID); err != nil {
		return "", err
	}

	if err := s.syncTaskCenterTask(ctx, kind, taskID, fileSize, serverID, remotePath, retryOfID, attempt, intent, resources); err != nil {
		return "", err
	}
	s.tasks[taskID] = &desktopSFTPTask{kind: kind, createdAt: now, desktopSFTPTaskStatus: desktopSFTPTaskStatus{
		ID: taskID, Type: string(kind), FileName: fileName, FileSize: fileSize, ServerID: serverID, RemotePath: remotePath,
		Status: "pending", Stage: "stream", Total: fileSize, CreatedAt: now.Format(time.RFC3339Nano), UpdatedAt: now.Format(time.RFC3339Nano)}}
	return taskID, nil
}

func (s *DesktopSFTPService) syncTaskCenterTask(ctx context.Context, kind desktopSFTPTaskKind, taskID string, fileSize int64, serverID string, remotePath string, retryOfID string, attempt int, intent *desktopTransferIntent, resources []activitystats.Resource) error {
	transfer := kind == desktopSFTPTaskUpload || kind == desktopSFTPTaskDownload || kind == desktopSFTPTaskTransfer
	if transfer != (intent != nil) {
		return errors.New("transfer intent required")
	}
	sourceType := "desktop_sftp"
	if transfer {
		sourceType = "transfer_job"
	}
	if s.taskCenter == nil {
		return errors.New("task center unavailable")
	}
	bytesTotal := fileSize
	if kind == desktopSFTPTaskDelete || kind == desktopSFTPTaskDeleteEntry {
		bytesTotal = 0
	}
	parent, _ := ctx.Value(desktopAIExecutionContextKey{}).(desktopAIExecutionParent)
	actor := desktopLocalActor()
	if parent.ID != "" {
		actor = parent.Actor
	}
	input := desktopTaskCreateInput{Transfer: intent, ParentWorkID: parent.ID, Resources: resources, Actor: actor, RetryOfID: retryOfID, Attempt: attempt, ID: taskID, TaskType: desktopSFTPTaskCenterType(kind), Title: desktopSFTPTaskCenterTitle(kind),
		SourceType: sourceType, SourceID: taskID, ServerID: serverID, Resource: remotePath, TotalCount: desktopSFTPTaskTotalCount(kind, fileSize), BytesTotal: bytesTotal, Cancelable: true, Retryable: kind == desktopSFTPTaskDelete}
	attachMCPTask(ctx, &input)
	_, err := s.taskCenter.create(input)
	if err == nil {
		mcpTaskCreated(ctx, taskID)
	}
	return err
}

func (s *DesktopSFTPService) startTask(taskID string, status string, total int64) error {
	now := time.Now().UTC()

	s.taskMu.Lock()
	task, ok := s.tasks[taskID]
	if !ok {
		s.taskMu.Unlock()
		return errors.New("task not found")
	}
	if task.cancelled || task.Status == "cancelled" {
		s.taskMu.Unlock()
		s.finishCanceledTask(taskID, 0, 0)
		return errDesktopSFTPTaskCancelled
	}
	if !task.startedAt.IsZero() || task.EndedAt != "" {
		s.taskMu.Unlock()
		return errors.New("task already started")
	}
	if s.taskCenter == nil {
		s.taskMu.Unlock()
		return errors.New("task center unavailable")
	}
	if err := s.taskCenter.start(taskID, task.Stage); err != nil {
		s.taskMu.Unlock()
		return err
	}
	task.Status = status
	if total > 0 {
		task.FileSize = total
		task.Total = total
	}
	task.Progress = 0
	task.Loaded = 0
	task.SpeedBps = 0
	task.Error = ""
	task.Message = ""
	task.startedAt = now
	task.StartedAt = now.Format(time.RFC3339Nano)
	task.UpdatedAt = task.StartedAt
	s.taskMu.Unlock()
	return nil
}

func (s *DesktopSFTPService) updateTaskProgress(taskID string, loaded int64, total int64, stage string) error {
	now := time.Now().UTC()

	s.taskMu.Lock()
	task, ok := s.tasks[taskID]
	if !ok {
		s.taskMu.Unlock()
		return nil
	}
	if task.EndedAt != "" {
		s.taskMu.Unlock()
		return errors.New("task already finished")
	}
	cancelled := task.cancelled || task.Status == "cancelled"
	previousTotal := task.Total
	previousStage := task.Stage
	if total > 0 {
		task.FileSize = total
		task.Total = total
	}
	if loaded < 0 {
		loaded = 0
	}
	task.Loaded = loaded
	if stage != "" {
		task.Stage = stage
	}
	task.Progress = desktopSFTPProgressPercent(task.Loaded, task.Total)
	if !task.startedAt.IsZero() {
		elapsed := now.Sub(task.startedAt).Seconds()
		if elapsed > 0 {
			task.SpeedBps = int64(float64(task.Loaded) / elapsed)
		}
	}
	task.UpdatedAt = now.Format(time.RFC3339Nano)
	progress, taskStage := task.Progress, task.Stage
	kind := task.kind
	completedFiles := task.committedFiles
	loaded, taskTotal := task.Loaded, task.Total
	shouldSyncTaskCenter := s.taskCenter != nil && (task.taskCenterUpdatedAt.IsZero() ||
		now.Sub(task.taskCenterUpdatedAt) >= desktopSFTPTaskCenterProgressInterval ||
		(previousTotal <= 0 && taskTotal > 0) ||
		previousStage != taskStage ||
		progress >= 100)
	if shouldSyncTaskCenter {
		task.taskCenterUpdatedAt = now
	}
	s.taskMu.Unlock()
	// A writer has already accepted these bytes. Even if cancellation arrived
	// during the write, keep its last receipt in the final attempted-byte total.
	if cancelled {
		return errDesktopSFTPTaskCancelled
	}
	if shouldSyncTaskCenter {
		if kind == desktopSFTPTaskDelete {
			loaded, taskTotal = 0, 0
		}
		return s.taskCenter.updateProgress(taskID, progress, taskStage, loaded, taskTotal, completedFiles, 0)
	}
	return nil
}

func (s *DesktopSFTPService) completeTask(taskID string, message string) error {
	return s.completeTaskOutcome(taskID, "succeeded", message, 1, 0)
}

func (s *DesktopSFTPService) completeTaskOutcome(taskID, status, message string, successCount, failureCount int) error {
	completed := int64(0)
	if status == "succeeded" {
		completed = -1
	}
	return s.settleTask(taskID, status, message, "", successCount, failureCount, completed)
}

func (s *DesktopSFTPService) failTask(taskID string, err error) error {
	failures := 1
	if errors.Is(err, errDesktopSFTPCommitUnknown) || errors.Is(err, errDesktopSFTPDeleteUnknown) || errors.Is(err, errDesktopSFTPTaskCancelled) || errors.Is(err, context.Canceled) {
		failures = 0
	}
	return s.failTaskOutcome(taskID, err, 0, failures, 0)
}

func (s *DesktopSFTPService) failTaskOutcome(taskID string, err error, successCount, failureCount int, completed int64) error {
	if errors.Is(err, errDesktopSFTPCommitUnknown) || errors.Is(err, errDesktopSFTPDeleteUnknown) {
		code := "remote_commit_unknown"
		if errors.Is(err, errDesktopSFTPDeleteUnknown) {
			code = "remote_delete_unknown"
		}
		return s.settleTask(taskID, "unknown", err.Error(), code, successCount, failureCount, completed)
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return s.settleTask(taskID, "timeout", err.Error(), "sftp_timeout", successCount, failureCount, completed)
	}
	if errors.Is(err, errDesktopSFTPTaskCancelled) || errors.Is(err, context.Canceled) {
		return s.settleTask(taskID, "canceled", "执行已停止，取消前完成的操作保留", "", successCount, failureCount, completed)
	}
	message := ""
	if err != nil {
		message = err.Error()
	}
	status := "failed"
	if successCount > 0 {
		status = "partial_success"
	}
	return s.settleTask(taskID, status, message, "sftp_failed", successCount, failureCount, completed)
}

func (s *DesktopSFTPService) settleTask(taskID, status, message, errorCode string, successCount, failureCount int, completed int64) error {
	now := time.Now().UTC()
	s.taskMu.Lock()
	task, ok := s.tasks[taskID]
	if !ok || task.EndedAt != "" {
		s.taskMu.Unlock()
		return nil
	}
	processed, total := task.Loaded, task.Total
	if task.kind == desktopSFTPTaskDelete || task.kind == desktopSFTPTaskDeleteEntry {
		processed, total, completed = 0, 0, 0
	}
	if completed < 0 {
		completed = processed
	}
	switch status {
	case "succeeded", "partial_success":
		task.Status = "completed"
		task.Progress = 100
	case "unknown":
		task.Status = "unknown"
	case "canceled":
		task.Status = "cancelled"
		task.cancelled = true
	default:
		task.Status = "failed"
	}
	task.Message = message
	if status != "succeeded" {
		task.Error = message
	}
	task.endedAt = now
	task.settling = true
	task.EndedAt, task.UpdatedAt = now.Format(time.RFC3339Nano), now.Format(time.RFC3339Nano)
	bound := task.ServerID != ""
	detailJSON := task.detailJSON
	s.taskMu.Unlock()
	defer func() {
		s.taskMu.Lock()
		task.settling = false
		s.taskMu.Unlock()
	}()
	if s.taskCenter != nil && bound {
		resultData := map[string]any{"message": message, "success_count": successCount, "failure_count": failureCount}
		if detailJSON != "" {
			resultData["details"] = json.RawMessage(detailJSON)
		}
		result, _ := json.Marshal(resultData)
		outcome := desktopTaskCompletion{Status: status, ResultJSON: string(result), ErrorCode: errorCode, SuccessCount: successCount, FailureCount: failureCount, FinishedAt: now.Format(time.RFC3339Nano), Metrics: &desktopTaskFinalMetrics{Processed: processed, Total: total, Completed: completed}}
		if status != "succeeded" {
			outcome.ErrorMessage = message
		}
		if err := s.taskCenter.completeOutcome(taskID, outcome); err != nil {
			desktopLogPrintf("SFTP result storage failed: task=%s error=%v", taskID, err)
			return err
		}
	}
	return nil
}

// Request cancellation first. Only the worker that observes cancellation (or
// a task that has not started) can record a canceled result.
func (s *DesktopSFTPService) cancelTask(taskID string, kind desktopSFTPTaskKind) error {
	taskID = strings.TrimSpace(taskID)
	s.taskMu.Lock()
	task, ok := s.tasks[taskID]
	if !ok || task.kind != kind {
		s.taskMu.Unlock()
		return errors.New("task not found")
	}
	if task.EndedAt != "" {
		s.taskMu.Unlock()
		return nil
	}
	task.cancelled = true
	task.Status = "canceling"
	task.Message = "已请求取消"
	task.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	unstarted := task.startedAt.IsZero()
	cancel := task.cancel
	bound := task.ServerID != ""
	s.taskMu.Unlock()
	if cancel != nil {
		cancel()
	}
	if s.taskCenter != nil && bound {
		if _, err := s.taskCenter.requestCancel(taskID); err != nil {
			desktopLogPrintf("SFTP cancellation accepted; request persistence failed: %s", taskID)
		}
	}
	if unstarted {
		s.finishCanceledTask(taskID, 0, 0)
	}
	return nil
}

func (s *DesktopSFTPService) finishCanceledTask(taskID string, successCount, failureCount int) {
	s.settleTask(taskID, "canceled", "执行已停止，取消前完成的操作保留", "", successCount, failureCount, 0)
}

func (s *DesktopSFTPService) CancelDesktopTask(taskID string) bool {
	s.taskMu.Lock()
	_, exists := s.tasks[strings.TrimSpace(taskID)]
	s.taskMu.Unlock()
	if !exists {
		return false
	}
	return s.cancelAnyTask(taskID) == nil
}

func (s *DesktopSFTPService) cancelAnyTask(taskID string) error {
	taskID = strings.TrimSpace(taskID)
	if taskID == "" {
		return nil
	}

	s.taskMu.Lock()
	task, ok := s.tasks[taskID]
	kind := desktopSFTPTaskTransfer
	if ok {
		kind = task.kind
	}
	s.taskMu.Unlock()

	return s.cancelTask(taskID, kind)
}

func (s *desktopFileTasks) isTaskCancelled(taskID string) bool {
	s.taskMu.Lock()
	defer s.taskMu.Unlock()

	task, ok := s.tasks[taskID]
	return ok && (task.cancelled || task.Status == "cancelled")
}

func (s *desktopFileTasks) pruneSettledTasksLocked(now time.Time) {
	const settledTaskTTL = time.Hour
	for taskID, task := range s.tasks {
		if task.EndedAt == "" || task.endedAt.IsZero() || task.settling {
			continue
		}
		if now.Sub(task.endedAt) > settledTaskTTL {
			delete(s.tasks, taskID)
		}
	}
}

func desktopSFTPProgressPercent(loaded int64, total int64) int {
	if total <= 0 {
		return 0
	}
	percent := int(float64(loaded) / float64(total) * 100)
	if percent < 0 {
		return 0
	}
	if percent > 100 {
		return 100
	}
	return percent
}
