package app

import (
	"github.com/wailsapp/wails/v3/pkg/application"
)

func (s *DesktopAIService) emitAISessionSnapshot(record desktopAISessionRecord) {
	view := record.toView()
	s.emitAISessionEvent(DesktopAISessionEvent{
		SessionID: record.ID,
		Type:      "session",
		Session:   &view,
	})
}

// Like the server's task events: the open conversation sees each task change
// during a run; committed history replaces it when the run returns.
func (s *DesktopAIService) emitAITaskSnapshot(record desktopAISessionRecord, tasks ...DesktopAITaskView) {
	s.emitAISessionSnapshot(record)
	for index := range tasks {
		s.emitAISessionEvent(DesktopAISessionEvent{SessionID: record.ID, Type: "task.updated", Task: &tasks[index]})
	}
}

func (s *DesktopAIService) emitAISessionEvent(event DesktopAISessionEvent) {
	s.mu.Lock()
	request := s.activeRequests[event.SessionID]
	failed := request != nil && request.StorageErr != nil
	s.mu.Unlock()
	if failed && event.Type != "error" {
		return
	}
	app := application.Get()
	if app == nil || app.Event == nil {
		return
	}

	bounded, send, err := desktopAIWireEvent(event)
	if err != nil {
		bounded = DesktopAISessionEvent{SessionID: event.SessionID, Type: "error", Error: "AI 实时更新无法传递，请重新读取会话历史。"}
	}
	if err != nil || send {
		app.Event.Emit(desktopAISessionEvent, bounded)
	}
}
