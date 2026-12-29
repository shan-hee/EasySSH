package runtime

import (
	"github.com/easyssh/server/internal/domain/aichat/registry"
	"github.com/easyssh/shared/aipermission"
	"github.com/easyssh/shared/aitooloutput"
	"github.com/easyssh/shared/aitools"
	"github.com/easyssh/shared/aiworkspace"
	"github.com/easyssh/shared/protocol"
)

func normalizePermissionMode(raw string) string {
	return aipermission.NormalizeMode(raw)
}

func requiresUserConfirmation(permissionMode string, spec registry.ToolSpec) bool {
	ordinary := spec.ConfirmStrategy == registry.ConfirmUser
	return aipermission.RequiresConfirmation(permissionMode, ordinary)
}

func (m *Manager) visibleToolsForSession(s *session) []registry.ToolSpec {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.visibleToolsForSessionLocked(s)
}

func (m *Manager) visibleToolsForSessionLocked(s *session) []registry.ToolSpec {
	tools := m.registry.VisibleForMode(s.permissionMode)
	resultReader, _ := m.sessionToolSpec(s, aitooloutput.ReadResultTool)
	artifactTool, _ := m.sessionToolSpec(s, aiworkspace.CreateTool)
	tools = append(tools, resultReader, artifactTool)
	filtered := make([]registry.ToolSpec, 0, len(tools))
	for _, tool := range tools {
		if tool.Name == "propose_server_context" && s.actor.Kind != "" && s.actor.Kind != protocol.Owner {
			continue
		}
		parameters, visible := aitools.ScopedParameters(&s.scope, tool.Name, tool.Parameters)
		if !visible {
			continue
		}
		tool.Parameters = parameters
		filtered = append(filtered, tool)
	}
	return filtered
}
