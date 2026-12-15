package app

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/easyssh/shared/aichatui"
	"github.com/easyssh/shared/aiprovider"
	"github.com/easyssh/shared/aitooloutput"
	"github.com/easyssh/shared/aitools"
	"github.com/easyssh/shared/aiworkspace"
)

type desktopAIToolResult struct {
	Artifact      *aiworkspace.FileArtifact
	CommandOutput string
	Content       string
	IsError       bool
	Unknown       bool
	Cancelled     bool
}

func (s *DesktopAIService) materializeDesktopAITasks(ctx context.Context, record desktopAISessionRecord, assistantMessageID string, toolCalls []aiprovider.ToolCall) ([]DesktopAITaskView, []string, bool) {
	tasks := make([]DesktopAITaskView, 0, len(toolCalls))
	autoTaskIDs := make([]string, 0, len(toolCalls))
	pendingConfirm := false
	for _, toolCall := range toolCalls {
		spec, ok := desktopAIToolSpecByName(record.PermissionMode, record.Scope, toolCall.Name)
		toolCall = aitools.ScopeToolCall(desktopAISharedScope(record.Scope), toolCall, spec.Parameters)
		args := aitools.DecodeArguments(toolCall.Arguments)
		now := time.Now().UTC().Format(desktopAITimeLayout)
		taskID := newDesktopAIID("ai-task")
		task := DesktopAITaskView{
			ID:                   taskID,
			AssistantMessageID:   assistantMessageID,
			ToolCallID:           desktopAIFirstNonEmpty(toolCall.ID, taskID),
			ToolName:             toolCall.Name,
			ToolDisplayName:      desktopAIFirstNonEmpty(spec.DisplayName, toolCall.Name),
			Summary:              aitools.SummarizeTask(toolCall.Name, args),
			Status:               DesktopAITaskQueued,
			Dangerous:            spec.Dangerous,
			RequiresConfirmation: desktopAIRequiresConfirmation(record.PermissionMode, spec),
			Arguments:            args,
			CreatedAt:            now,
			UpdatedAt:            now,
		}
		if trackedDesktopAITool(task.ToolName) {
			origin, err := s.newExecutionOrigin(ctx, task)
			record.ExecutionOrigins[task.ID] = origin
			if err != nil {
				task.Status = DesktopAITaskFailed
				task.Error = err.Error()
				task.Result = task.Error
				tasks = append(tasks, task)
				continue
			}
		}
		if !ok {
			task.Status = DesktopAITaskFailed
			task.Error = fmt.Sprintf("未知工具: %s", toolCall.Name)
			task.Result = task.Error
			tasks = append(tasks, task)
			continue
		}
		if message := aitools.ValidateServerReference(desktopAISharedScope(record.Scope), spec.Parameters, aichatui.LatestServerReferences(toAichatUIMessages(record.Messages)), args); message != "" {
			task.Status = DesktopAITaskFailed
			task.Error = message
			task.Result = message
			tasks = append(tasks, task)
			continue
		}
		candidate := record
		candidate.Tasks = append(append([]DesktopAITaskView(nil), record.Tasks...), tasks...)
		if err := validateDesktopAIHistoryGrowth(candidate); err != nil {
			task.Status, task.Result = DesktopAITaskCancelled, err.Error()
			tasks = append(tasks, task)
			continue
		}
		if toolCall.Name == "write_file" {
			file, err := s.prepareDesktopWrite(ctx, args)
			if err != nil {
				task.Status = DesktopAITaskFailed
				task.Error = err.Error()
				task.Result = task.Error
				tasks = append(tasks, task)
				continue
			}
			task.Artifact = file
			summary := file.FileSummary
			task.File = &summary
		}

		if task.RequiresConfirmation {
			task.Status = DesktopAITaskWaitingConfirm
			pendingConfirm = true
		} else {
			autoTaskIDs = append(autoTaskIDs, taskID)
		}
		tasks = append(tasks, task)
	}
	return tasks, autoTaskIDs, pendingConfirm
}

func (s *DesktopAIService) executeDesktopAITask(ctx context.Context, record desktopAISessionRecord, taskID string) (desktopAISessionRecord, error) {
	if err := validateDesktopAIHistoryGrowth(record); err != nil {
		_, saveErr := s.failDesktopAITurn(record, err)
		return record, saveErr
	}
	taskIndex := desktopAIFindTaskIndex(record.Tasks, taskID)
	if taskIndex < 0 {
		return record, errors.New("AI task not found")
	}

	now := time.Now().UTC().Format(desktopAITimeLayout)
	if ctx.Err() != nil {
		cancelDesktopAIActiveTasks(&record, now)
		record.Status = DesktopAISessionIdle
		record.UpdatedAt = now
		if err := s.saveSession(record); err != nil {
			return record, err
		}
		s.emitAISessionSnapshot(record)
		return record, nil
	}

	spec, ok := desktopAIToolSpecByName(record.PermissionMode, record.Scope, record.Tasks[taskIndex].ToolName)
	if !ok {
		record.Tasks[taskIndex].Status = DesktopAITaskFailed
		record.Tasks[taskIndex].Error = fmt.Sprintf("当前权限不允许执行工具: %s", record.Tasks[taskIndex].ToolName)
		record.Tasks[taskIndex].Result = record.Tasks[taskIndex].Error
		record.Tasks[taskIndex].UpdatedAt = now
		record.UpdatedAt = now
		if err := s.saveSession(record); err != nil {
			return record, err
		}
		s.emitAITaskSnapshot(record, record.Tasks[taskIndex])
		return record, nil
	}
	if message := aitools.ValidateServerReference(desktopAISharedScope(record.Scope), spec.Parameters, aichatui.LatestServerReferences(toAichatUIMessages(record.Messages)), record.Tasks[taskIndex].Arguments); message != "" {
		record.Tasks[taskIndex].Status = DesktopAITaskFailed
		record.Tasks[taskIndex].Error = message
		record.Tasks[taskIndex].Result = message
		record.Tasks[taskIndex].UpdatedAt = now
		record.UpdatedAt = now
		if err := s.saveSession(record); err != nil {
			return record, err
		}
		s.emitAITaskSnapshot(record, record.Tasks[taskIndex])
		return record, nil
	}
	record.Tasks[taskIndex].Arguments = aitools.EnforceScopedArguments(desktopAISharedScope(record.Scope), spec.Parameters, record.Tasks[taskIndex].Arguments)

	record.Tasks[taskIndex].Status = DesktopAITaskRunning
	record.Tasks[taskIndex].UpdatedAt = now
	record.Status = DesktopAISessionRunning
	record.UpdatedAt = now
	if err := s.saveSession(record); err != nil {
		return record, err
	}
	if ctx.Err() != nil {
		record.Tasks[taskIndex].Status = DesktopAITaskCancelled
		record.Tasks[taskIndex].Result = "操作未开始，已取消。"
		cancelDesktopAIQueuedTasks(&record, time.Now().UTC().Format(desktopAITimeLayout))
		record.Status, record.UpdatedAt = DesktopAISessionIdle, time.Now().UTC().Format(desktopAITimeLayout)
		return record, s.saveSession(record)
	}
	s.emitAITaskSnapshot(record, record.Tasks[taskIndex])

	var result desktopAIToolResult
	var err error
	if record.Tasks[taskIndex].ToolName == aitooloutput.ReadResultTool {
		result = desktopAIReadToolResult(record, record.Tasks[taskIndex].Arguments)
	} else {
		result, err = s.executeWorkspaceTool(ctx, record.ID, record.Tasks[taskIndex])
	}
	record.Tasks[taskIndex].CommandOutput = result.CommandOutput
	if result.Artifact != nil {
		record.Tasks[taskIndex].Artifact = result.Artifact
		summary := result.Artifact.FileSummary
		record.Tasks[taskIndex].File = &summary
	}

	now = time.Now().UTC().Format(desktopAITimeLayout)
	applyDesktopAIToolOutcome(&record.Tasks[taskIndex], result, err)
	if result.Unknown || ctx.Err() != nil {
		cancelDesktopAIQueuedTasks(&record, now)
		record.Status = DesktopAISessionIdle
	}
	record.Tasks[taskIndex].UpdatedAt = now
	record.UpdatedAt = now
	if err := s.saveSession(record); err != nil {
		return record, err
	}
	s.emitAITaskSnapshot(record, record.Tasks[taskIndex])
	return record, nil
}

func desktopAIFindTaskIndex(tasks []DesktopAITaskView, taskID string) int {
	for index, task := range tasks {
		if task.ID == taskID {
			return index
		}
	}
	return -1
}

func desktopAIHasPendingConfirmation(tasks []DesktopAITaskView) bool {
	for _, task := range tasks {
		if task.Status == DesktopAITaskWaitingConfirm {
			return true
		}
	}
	return false
}
