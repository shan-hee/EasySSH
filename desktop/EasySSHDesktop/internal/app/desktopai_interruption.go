package app

import (
	"github.com/easyssh/shared/aichatui"
)

func cancelDesktopAIActiveTasks(record *desktopAISessionRecord, now string) {
	for index := range record.Tasks {

		task := &record.Tasks[index]
		next := DesktopAITaskStatus(aichatui.StatusAfterInterruption(aichatui.TaskStatus(task.Status)))
		if next == task.Status {
			continue
		}
		task.Status = next
		task.UpdatedAt = now
		if next == DesktopAITaskUnknown {
			task.Error = "执行中断，远端结果未知；先核对，不能直接重试。"
		} else {
			task.Result = "操作未开始，已取消。"
			task.Error = ""
		}
	}
}

func markDesktopAIRunStopped(record *desktopAISessionRecord, now string) {

	index := aichatui.LastTurnAssistant(record.Messages, func(m *DesktopAIMessageView) string { return m.Role })
	if index >= 0 {

		if record.Messages[index].StoppedAt == "" {
			record.Messages[index].StoppedAt = now
		}
		return
	}

	record.Messages = append(record.Messages, DesktopAIMessageView{ID: newDesktopAIID("msg"), Role: "assistant", CreatedAt: now, StoppedAt: now})
}
