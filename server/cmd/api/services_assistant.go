package main

import (
	"context"
	"fmt"
	"time"

	"github.com/easyssh/server/internal/domain/aichat"
	"github.com/easyssh/server/internal/domain/aichat/runtime"
	"github.com/easyssh/server/internal/domain/automation"
	"github.com/easyssh/server/internal/domain/chatbridge"
)

type assistantServices struct {
	runtime    *runtime.Manager
	bridge     *chatbridge.Service
	automation *automation.Service
}

func (assistant *assistantServices) configure(ctx context.Context, app host, identity *identityServices, workspace *workspaceServices, tasks *taskServices, files *fileServices, settings *configuration) error {
	var err error
	// AI 工具执行器和会话运行时
	aiToolExecutor := aichat.NewToolExecutorService(workspace.servers, files.sftp.GetPool(), app.cipher, workspace.hostKeys.GetHostKeyPolicy(), workspace.opsContext)
	assistant.automation, err = automation.NewService(aiToolExecutor, tasks.batches, tasks.center, workspace.scripts, workspace.activities)
	if err != nil {
		return fmt.Errorf("Initialize automation tools: %w", err)
	}
	assistant.runtime = aichat.NewRuntimeManager(settings.ai, aiToolExecutor)
	recoveryCtx, recoveryCancel := context.WithTimeout(ctx, 30*time.Second)
	recoveryErr := runtime.RecoverInterrupted(recoveryCtx, app.db, workspace.content)
	recoveryCancel()
	if recoveryErr != nil {
		return fmt.Errorf("恢复 AI 执行记录失败: %w", recoveryErr)
	}
	assistant.runtime.SetSessionStore(runtime.NewGormSessionStore(app.db, workspace.content))
	assistant.bridge = chatbridge.NewService(app.db, app.cipher, assistant.runtime, identity.runtime)
	assistant.runtime.SetInstructionsSource(assistant.bridge.SessionInstructions)
	assistant.runtime.SetCompactionSettings(func(ctx context.Context) (runtime.CompactionSettings, error) {
		current, err := settings.system.Get(ctx)
		if err != nil {
			return runtime.CompactionSettings{}, err
		}
		return runtime.CompactionSettings{Enabled: current.AICompactionEnabled, ContextWindow: current.AIContextWindow, ThresholdPercent: current.AICompactionThreshold, KeepTurns: current.AICompactionKeepTurns}, nil
	})
	return nil
}
