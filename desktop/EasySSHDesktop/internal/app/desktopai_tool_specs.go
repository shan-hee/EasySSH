package app

import (
	"github.com/easyssh/shared/aipermission"
	"github.com/easyssh/shared/aitooloutput"
	"github.com/easyssh/shared/aitools"
	"github.com/easyssh/shared/aiworkspace"
)

type desktopAIToolSpec struct {
	Name            string
	DisplayName     string
	Description     string
	Parameters      map[string]interface{}
	Dangerous       bool
	ConfirmStrategy desktopAIConfirmStrategy
	SupportedModes  []string
}

func desktopAIAllToolSpecs() []desktopAIToolSpec {
	specs := []desktopAIToolSpec{
		{
			Name: aiworkspace.CreateTool, DisplayName: "生成文件", Description: aiworkspace.CreateDescription,
			Parameters: aiworkspace.CreateParameters(),
		},
		{
			Name: aitooloutput.ReadResultTool, DisplayName: "查看执行结果", Description: aitooloutput.ReadResultDescription,
			Parameters: aitooloutput.ReadResultParameters(),
		},
	}
	for _, definition := range aitools.Definitions() {
		if definition.Name == "get_server_context" || definition.Name == "propose_server_context" {
			continue
		}
		specs = append(specs, desktopAIToolSpec{
			Name: definition.Name, DisplayName: definition.DisplayName,
			Description: definition.Description, Parameters: definition.Parameters,
		})
	}

	for i := range specs {
		policy := aipermission.PolicyFor(specs[i].Name)
		specs[i].Dangerous, specs[i].ConfirmStrategy = policy.Dangerous, desktopAIConfirmNone
		if policy.Confirm {
			specs[i].ConfirmStrategy = desktopAIConfirmUser
		}
		specs[i].SupportedModes = policy.Modes()
	}
	return specs
}

func desktopAIVisibleToolSpecs(permission DesktopAIPermissionMode, scope *DesktopAISessionScope) []desktopAIToolSpec {
	mode := normalizeDesktopAIPermission(permission)
	result := make([]desktopAIToolSpec, 0)
	for _, tool := range desktopAIAllToolSpecs() {
		if !aipermission.SupportsMode(string(mode), tool.SupportedModes) {
			continue
		}
		parameters, visible := aitools.ScopedParameters(desktopAISharedScope(scope), tool.Name, tool.Parameters)
		if !visible {
			continue
		}
		tool.Parameters = parameters
		result = append(result, tool)
	}
	return result
}

func desktopAIToolSpecByName(permission DesktopAIPermissionMode, scope *DesktopAISessionScope, name string) (desktopAIToolSpec, bool) {
	for _, tool := range desktopAIVisibleToolSpecs(permission, scope) {
		if tool.Name == name {
			return tool, true
		}
	}
	return desktopAIToolSpec{}, false
}

func normalizeDesktopAIPermission(permission DesktopAIPermissionMode) DesktopAIPermissionMode {
	return DesktopAIPermissionMode(aipermission.NormalizeMode(string(permission)))
}

func desktopAIRequiresConfirmation(permission DesktopAIPermissionMode, spec desktopAIToolSpec) bool {
	ordinary := spec.ConfirmStrategy == desktopAIConfirmUser
	return aipermission.RequiresConfirmation(string(permission), ordinary)
}
