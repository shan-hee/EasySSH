package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"time"

	"github.com/pelletier/go-toml/v2"
	"github.com/tidwall/gjson"
	"github.com/tidwall/pretty"
)

const mcpEntry = "easyssh-local"

type DesktopMCPIntegration struct {
	App              string `json:"app"`
	Installed        bool   `json:"installed"`
	Status           string `json:"status"`
	ConfigPath       string `json:"config_path,omitempty"`
	SupportsOneClick bool   `json:"supports_one_click"`
	ClientID         string `json:"bound_client_id,omitempty"`
	ClientName       string `json:"bound_client_name,omitempty"`
	ConfiguredAt     string `json:"configured_at,omitempty"`
	Detail           string `json:"status_detail,omitempty"`
}

type DesktopMCPPreview struct {
	App        string            `json:"app"`
	ClientID   string            `json:"client_id"`
	Transport  string            `json:"transport"`
	Format     string            `json:"format"`
	ConfigPath string            `json:"config_path,omitempty"`
	Executable string            `json:"executable_path"`
	Args       []string          `json:"args"`
	Env        map[string]string `json:"env"`
	Snippet    string            `json:"snippet"`
	Masked     string            `json:"masked_snippet"`
}

func mcpConfigPath(app string) (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	switch app {
	case "codex":
		dir := os.Getenv("CODEX_HOME")
		if dir == "" {
			dir = filepath.Join(home, ".codex")
		}
		if !filepath.IsAbs(dir) {
			return "", errors.New("invalid CODEX_HOME")
		}
		return filepath.Join(dir, "config.toml"), nil
	case "claude-code":
		if dir := os.Getenv("CLAUDE_CONFIG_DIR"); dir != "" {
			if !filepath.IsAbs(dir) {
				return "", errors.New("invalid CLAUDE_CONFIG_DIR")
			}
			return filepath.Join(dir, ".claude.json"), nil
		}
		return filepath.Join(home, ".claude.json"), nil
	case "cursor":
		return filepath.Join(home, ".cursor", "mcp.json"), nil
	case "vscode":
		dir, err := os.UserConfigDir()
		if err != nil {
			return "", err
		}
		return filepath.Join(dir, "Code", "User", "mcp.json"), nil
	case "generic":
		return "", nil
	default:
		return "", errors.New("unknown MCP application")
	}
}

func mcpRoot(app string) string {
	switch app {
	case "codex":
		return "mcp_servers"
	case "vscode":
		return "servers"
	default:
		return "mcpServers"
	}
}

func mcpEntryValue(app, path, token string) map[string]any {
	value := map[string]any{"command": path, "args": []any{"mcp", "serve"}, "env": map[string]any{mcpTokenEnv: token}}
	switch app {
	case "vscode", "claude-code":
		value["type"] = "stdio"
	case "generic":
		value["transport"] = "stdio"
	}
	return value
}

func mcpSnippet(app, path, token string) string {
	if app == "codex" {
		p, _ := json.Marshal(path)
		t, _ := json.Marshal(token)
		return "[mcp_servers." + mcpEntry + "]\ncommand = " + string(p) + "\nargs = [\"mcp\", \"serve\"]\nenv = { EASYSSH_MCP_TOKEN = " + string(t) + " }\n"
	}
	entry := mcpEntryValue(app, path, token)
	if app != "generic" {
		entry = map[string]any{mcpRoot(app): map[string]any{mcpEntry: entry}}
	}
	b, _ := json.MarshalIndent(entry, "", "  ")
	return string(b)
}

func (s *DesktopMCPService) GetConfigPreview(app, id string) (DesktopMCPPreview, error) {
	var out DesktopMCPPreview
	path, err := mcpConfigPath(app)
	if err != nil {
		return out, err
	}
	exe, err := os.Executable()
	if err != nil {
		return out, err
	}
	c, encrypted, err := s.client(id)
	if err != nil || c.state() != "idle" {
		return out, errMCPAccess
	}
	token, err := decryptDesktopCredential(encrypted, "desktop_mcp_clients", id, "credential")
	if err != nil || token == "" {
		return out, errMCPAccess
	}
	format := "json"
	if app == "codex" {
		format = "toml"
	}
	return DesktopMCPPreview{App: app, ClientID: id, Transport: "stdio", Format: format, ConfigPath: path, Executable: exe, Args: []string{"mcp", "serve"}, Env: map[string]string{mcpTokenEnv: token}, Snippet: mcpSnippet(app, exe, token), Masked: mcpSnippet(app, exe, "••••••••••••••••")}, nil
}

var errMCPConfig = errors.New("cannot safely merge MCP configuration; review the local configuration file")

func parseMCPConfig(app string, raw []byte) (map[string]any, error) {
	root := map[string]any{}
	if len(bytes.TrimSpace(raw)) == 0 {
		return root, nil
	}
	var err error
	if app == "codex" {
		err = toml.Unmarshal(raw, &root)
	} else {
		if app == "vscode" || app == "cursor" {
			raw = pretty.Spec(raw)
		}
		decoder := json.NewDecoder(bytes.NewReader(raw))
		decoder.UseNumber()
		if !json.Valid(raw) {
			return nil, errMCPConfig
		}
		err = decoder.Decode(&root)
	}
	if err != nil || root == nil {
		return nil, errMCPConfig
	}
	return root, nil
}

func readMCPConfig(path string) ([]byte, error) {
	st, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil || !st.Mode().IsRegular() || st.Size() > 16<<20 {
		return nil, errMCPConfig
	}
	return os.ReadFile(path)
}

// Refuse to overwrite a manually configured server or third-party options.
func managedMCPEntry(app string, raw any) bool {
	entry, ok := raw.(map[string]any)
	if !ok {
		return false
	}
	path, _ := entry["command"].(string)
	env, _ := entry["env"].(map[string]any)
	token, _ := env[mcpTokenEnv].(string)
	return path != "" && token != "" && reflect.DeepEqual(entry, mcpEntryValue(app, path, token))
}

func (s *DesktopMCPService) integration(app string) DesktopMCPIntegration {
	state := DesktopMCPIntegration{App: app, Status: "not_configured", SupportsOneClick: app != "generic"}
	if app == "generic" {
		return state
	}
	path, err := mcpConfigPath(app)
	state.ConfigPath = path
	if err != nil {
		state.SupportsOneClick = false
		state.Detail = err.Error()
		return state
	}
	if info, e := os.Stat(path); e == nil {
		state.Installed = true
		state.ConfiguredAt = info.ModTime().UTC().Format(time.RFC3339Nano)
	} else {
		state.Status = "not_detected"
	}
	data, err := readMCPConfig(path)
	doc, e := parseMCPConfig(app, data)
	if err != nil || e != nil {
		state.Status = "needs_update"
		state.SupportsOneClick = false
		state.Detail = errMCPConfig.Error()
		return state
	}
	entries, _ := doc[mcpRoot(app)].(map[string]any)
	if _, ok := entries[mcpEntry]; !ok {
		return state
	}
	state.Status = "needs_update"
	if !managedMCPEntry(app, entries[mcpEntry]) {
		state.SupportsOneClick = false
		state.Detail = errMCPConfig.Error()
		return state
	}
	entry, _ := entries[mcpEntry].(map[string]any)
	env, _ := entry["env"].(map[string]any)
	token, _ := env[mcpTokenEnv].(string)
	id, _, found := strings.Cut(token, ".")
	if !found {
		return state
	}
	c, encrypted, err := s.client(id)
	if err != nil {
		return state
	}
	state.ClientID = id
	state.ClientName = c.Name
	if c.state() != "idle" {
		return state
	}
	current, err := decryptDesktopCredential(encrypted, "desktop_mcp_clients", id, "credential")
	exe, e := os.Executable()
	if e == nil && err == nil && current != "" && reflect.DeepEqual(entry, mcpEntryValue(app, exe, current)) {
		state.Status = "configured"
	}
	return state
}

func (s *DesktopMCPService) ListIntegrations() []DesktopMCPIntegration {
	states := make([]DesktopMCPIntegration, 0, len(mcpApps))
	for _, app := range mcpApps {
		states = append(states, s.integration(app))
	}
	return states
}

var mcpTOMLHeader = regexp.MustCompile(`(?m)^[ \t]*\[mcp_servers\.easyssh-local\][ \t]*(#[^\n]*)?\r?$`)
var mcpTOMLNext = regexp.MustCompile(`(?m)^[ \t]*\[`)

// Edit only the managed entry. Parse the result and compare all other data
// before committing, so ambiguous TOML forms and JSONC are never rewritten.
func mergeMCPConfig(p DesktopMCPPreview, raw []byte) ([]byte, error) {
	app := p.App
	root := mcpRoot(app)
	before, err := parseMCPConfig(app, raw)
	if err != nil {
		return nil, err
	}
	entries, ok := before[root].(map[string]any)
	if !ok {
		if _, exists := before[root]; exists {
			return nil, errMCPConfig
		}
		entries = map[string]any{}
		before[root] = entries
	}
	previous, exists := entries[mcpEntry]
	if exists && !managedMCPEntry(app, previous) {
		return nil, errMCPConfig
	}
	value := mcpEntryValue(app, p.Executable, p.Env[mcpTokenEnv])
	entries[mcpEntry] = value
	var result []byte
	if app == "codex" {
		start, end := len(raw), len(raw)
		if exists {
			match := mcpTOMLHeader.FindIndex(raw)
			if match == nil {
				return nil, errMCPConfig
			}
			start = match[0]
			if next := mcpTOMLNext.FindIndex(raw[match[1]:]); next != nil {
				end = match[1] + next[0]
			}
		}
		result = append(result, raw[:start]...)
		if start > 0 && raw[start-1] != '\n' {
			result = append(result, '\n')
		}
		result = append(result, p.Snippet...)
		result = append(result, raw[end:]...)
	} else if len(bytes.TrimSpace(raw)) == 0 {
		result = []byte(p.Snippet + "\n")
	} else {
		clean := pretty.Spec(raw)
		obj := gjson.GetBytes(clean, root)
		key := mcpEntry
		var v any = value
		if !obj.Exists() {
			obj = gjson.ParseBytes(clean)
			key = root
			v = map[string]any{mcpEntry: value}
		}
		if !obj.IsObject() {
			return nil, errMCPConfig
		}
		entry := obj.Get(key)
		encoded, _ := json.MarshalIndent(v, "", "  ")
		if entry.Exists() {
			if entry.Index <= 0 || entry.Index+len(entry.Raw) > len(raw) {
				return nil, errMCPConfig
			}
			result = append(result, raw[:entry.Index]...)
			result = append(result, encoded...)
			result = append(result, raw[entry.Index+len(entry.Raw):]...)
		} else {
			at := obj.Index + 1
			result = append(result, raw[:at]...)
			result = append(result, []byte("\n  \""+key+"\": ")...)
			result = append(result, encoded...)
			if len(obj.Map()) > 0 {
				result = append(result, ',')
			}
			result = append(result, '\n')
			result = append(result, raw[at:]...)
		}
	}
	after, err := parseMCPConfig(app, result)
	if err != nil || !reflect.DeepEqual(before, after) {
		return nil, errMCPConfig
	}
	return result, nil
}

func (s *DesktopMCPService) ConfigureIntegration(app, id string) (DesktopMCPIntegration, error) {
	s.configMu.Lock()
	defer s.configMu.Unlock()
	var state DesktopMCPIntegration
	p, err := s.GetConfigPreview(app, id)
	if err != nil {
		return state, err
	}
	if p.ConfigPath == "" {
		return state, errors.New("manual configuration required")
	}
	if err = os.MkdirAll(filepath.Dir(p.ConfigPath), 0700); err != nil {
		return state, err
	}
	original, err := readMCPConfig(p.ConfigPath)
	if err != nil {
		return state, err
	}
	updated, err := mergeMCPConfig(p, original)
	if err != nil {
		return state, err
	}
	err = writeDesktopLocalAtomic(context.Background(), p.ConfigPath, func(f *os.File) error {
		now, e := readMCPConfig(p.ConfigPath)
		if e != nil || !bytes.Equal(original, now) {
			return errMCPConfig
		}
		_, e = f.Write(updated)
		return e
	})
	if err != nil {
		return state, err
	}
	state = s.integration(app)
	s.emit("integrations-changed", state)
	if state.Status != "configured" {
		return state, errMCPConfig
	}
	return state, nil
}
