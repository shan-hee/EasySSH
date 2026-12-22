package app

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/easyssh/shared/aitooloutput"
	"github.com/easyssh/shared/aitools"
	"github.com/easyssh/shared/aiworkspace"
	"github.com/easyssh/shared/protocol"
)

func (s *desktopRemoteTools) executeDesktopAITool(ctx context.Context, toolName string, args map[string]any) (desktopAIToolResult, error) {
	switch toolName {
	case aiworkspace.CreateTool:
		return createDesktopArtifact(args)
	case "list_servers":
		return s.executeDesktopAIListServers(ctx, args)
	case "get_server_info":
		return s.executeDesktopAIGetServerInfo(ctx, args)
	case "execute_command":
		return s.executeDesktopAICommand(ctx, args)
	case "list_directory":
		return s.executeDesktopAIListDirectory(ctx, args)
	case "read_file":
		return s.executeDesktopAIReadFile(ctx, args)
	case "write_file":
		return s.executeDesktopAIWriteFile(ctx, args)
	case "create_directory":
		return s.executeDesktopAICreateDirectory(ctx, args)
	case "delete_file":
		return s.executeDesktopAIDeleteFile(ctx, args)
	case "get_system_info":
		return s.executeDesktopAIGetSystemInfo(ctx, args)
	default:
		return desktopAIToolResult{Content: fmt.Sprintf("未知工具: %s", toolName), IsError: true}, nil
	}
}

func (s *desktopRemoteTools) executeDesktopAIListServers(ctx context.Context, _ map[string]any) (desktopAIToolResult, error) {
	if s.serverService == nil {
		return desktopAIToolError("服务器服务不可用"), nil
	}
	if err := ctx.Err(); err != nil {
		return desktopAIToolResult{}, err
	}
	result, err := s.serverService.List(protocol.ServerListRequest{Page: 1, Limit: 100})
	if err != nil {
		return desktopAIToolError("获取服务器列表失败: " + err.Error()), nil
	}
	payload := make([]map[string]any, 0, len(result.Data))
	for _, server := range result.Data {
		payload = append(payload, map[string]any{
			"id":             server.ID,
			"name":           desktopAIFirstNonEmpty(server.Name, server.Host),
			"host":           server.Host,
			"port":           server.Port,
			"username":       server.Username,
			"auth_method":    server.AuthMethod,
			"connected":      server.Connected,
			"group":          server.Group,
			"tags":           server.Tags,
			"description":    server.Description,
			"os":             server.OS,
			"last_connected": server.LastConnected,
		})
	}
	return desktopAIToolJSON(fmt.Sprintf("找到 %d 台服务器", len(payload)), payload), nil
}

func (s *desktopRemoteTools) executeDesktopAIGetServerInfo(ctx context.Context, args map[string]any) (desktopAIToolResult, error) {
	if s.serverService == nil {
		return desktopAIToolError("服务器服务不可用"), nil
	}
	serverID := desktopAIStringArg(args, "server_id")
	serverID = strings.TrimSpace(serverID)
	if serverID == "" {
		return desktopAIToolError("server_id is required"), nil
	}
	if err := ctx.Err(); err != nil {
		return desktopAIToolResult{}, err
	}
	server, err := s.serverService.GetById(serverID)
	if err != nil {
		return desktopAIToolError("获取服务器信息失败: " + err.Error()), nil
	}
	return desktopAIToolJSON("服务器信息", desktopToolServerInfo(server)), nil
}

func desktopToolServerInfo(server protocol.Server) map[string]any {
	return map[string]any{
		"id":              server.ID,
		"name":            server.Name,
		"host":            server.Host,
		"port":            server.Port,
		"username":        server.Username,
		"auth_method":     server.AuthMethod,
		"connected":       server.Connected,
		"group":           server.Group,
		"tags":            server.Tags,
		"description":     server.Description,
		"os":              server.OS,
		"last_connected":  server.LastConnected,
		"has_password":    server.HasPassword,
		"has_private_key": server.HasPrivateKey,
	}

}

func (s *desktopRemoteTools) executeDesktopAICommand(ctx context.Context, args map[string]any) (desktopAIToolResult, error) {
	if s.serverService == nil {
		return desktopAIToolError("服务器服务不可用"), nil
	}
	serverID := desktopAIStringArg(args, "server_id")
	command := desktopAIStringArg(args, "command")
	if serverID == "" || command == "" {
		return desktopAIToolError("server_id and command are required"), nil
	}
	timeoutSeconds := desktopAIIntArg(args, "timeout", 60)
	if timeoutSeconds <= 0 {
		timeoutSeconds = 60
	}
	if timeoutSeconds > 120 {
		timeoutSeconds = 120
	}
	select {
	case <-ctx.Done():
		return desktopAIToolResult{Cancelled: true, Content: "操作未开始，已取消。"}, nil
	default:
	}
	result, err := s.serverService.executeCommandContext(ctx, DesktopServerCommandInput{
		ServerID:  serverID,
		Command:   command,
		TimeoutMs: timeoutSeconds * 1000,
	})
	if err != nil {
		return desktopAIToolError("执行命令失败: " + err.Error()), nil
	}
	output := aitooloutput.Truncate(aitooloutput.Sanitize(result.Output), aitooloutput.StoredTextBytes)
	payload := map[string]any{
		"server_id":    result.ServerID,
		"command":      result.Command,
		"exit_code":    result.ExitCode,
		"outcome":      result.Outcome,
		"error":        result.Error,
		"duration_ms":  result.DurationMs,
		"started_at":   result.StartedAt,
		"completed_at": result.CompletedAt,
		"output":       output,
	}
	title := "命令执行成功"
	switch result.Outcome {
	case "unknown":
		title = "命令结果未知；先只读核对，不能直接重试"
	case "canceled":
		title = "命令未开始，已取消"
	case "failed":
		title = "命令执行失败"
	}
	toolResult := desktopAIToolJSON(title, payload)
	toolResult.Unknown = result.Outcome == "unknown"
	toolResult.Cancelled = result.Outcome == "canceled"
	toolResult.IsError = result.Outcome == "failed"
	toolResult.CommandOutput = output
	return toolResult, nil
}

func (s *desktopRemoteTools) executeDesktopAIListDirectory(ctx context.Context, args map[string]any) (desktopAIToolResult, error) {
	if s.sftpService == nil {
		return desktopAIToolError("SFTP 服务不可用"), nil
	}
	serverID := desktopAIStringArg(args, "server_id")
	remotePath := strings.TrimSpace(desktopAIStringArg(args, "path"))
	if remotePath == "" || remotePath == "~" || remotePath == "." {
		// The desktop SFTP service resolves ~ against the login directory;
		// its ordinary path normalization would turn . into /.
		remotePath = "~"
	}
	if serverID == "" {
		return desktopAIToolError("server_id is required"), nil
	}
	result, err := s.sftpService.ListDirectoryContext(ctx, DesktopSFTPPathInput{ServerID: serverID, Path: remotePath})
	if err != nil {
		return desktopAIToolError("列出目录失败: " + err.Error()), nil
	}
	entries := make([]aitools.DirectoryEntry, 0, len(result.Files))
	for _, file := range result.Files {
		entries = append(entries, aitools.DirectoryEntry{
			Name: file.Name, Path: file.Path, Size: file.Size,
			IsDir: file.IsDir, IsLink: file.IsLink, Permission: file.Permission,
			ModifiedAt: file.ModTime, LinkTarget: file.LinkTarget,
		})
	}
	return desktopAIToolResult{Content: aitools.DirectoryResult(result.Path, result.CanRead, entries,
		desktopAIIntArg(args, "offset", 0), desktopAIIntArg(args, "limit", 100))}, nil
}

func (s *desktopRemoteTools) executeDesktopAIReadFile(ctx context.Context, args map[string]any) (desktopAIToolResult, error) {
	if s.sftpService == nil {
		return desktopAIToolError("SFTP 服务不可用"), nil
	}
	serverID := desktopAIStringArg(args, "server_id")
	remotePath := desktopAIStringArg(args, "path")
	if serverID == "" || remotePath == "" {
		return desktopAIToolError("server_id and path are required"), nil
	}
	content, err := s.sftpService.ReadFileContext(ctx, DesktopSFTPPathInput{ServerID: serverID, Path: remotePath})
	if err != nil {
		return desktopAIToolError("读取文件失败: " + err.Error()), nil
	}
	output, outputErr := aitools.ReadFileResult(remotePath, content,
		desktopAIIntArg(args, "start_line", 1), desktopAIIntArg(args, "max_lines", 100))
	result := desktopAIToolResult{Content: output}
	if outputErr != nil {
		result.Content, result.IsError = outputErr.Error(), true
	}
	if file, err := aiworkspace.NewFile(remotePath, content, "utf8"); err == nil {
		file.Kind, file.Path, file.ServerID = "read", remotePath, serverID
		result.Artifact = file
	}
	return result, nil
}

func (s *desktopRemoteTools) executeDesktopAIWriteFile(ctx context.Context, args map[string]any) (desktopAIToolResult, error) {
	if s.sftpService == nil {
		return desktopAIToolError("SFTP 服务不可用"), nil
	}
	serverID := desktopAIStringArg(args, "server_id")
	remotePath := desktopAIStringArg(args, "path")
	content := desktopAIContentArg(args, "content")
	if serverID == "" || remotePath == "" {
		return desktopAIToolError("server_id and path are required"), nil
	}
	prepared := aiworkspace.PreparedFile(ctx)
	before, readErr := s.sftpService.ReadFileContext(ctx, DesktopSFTPPathInput{ServerID: serverID, Path: remotePath})
	exists := !errors.Is(readErr, os.ErrNotExist)
	if readErr != nil && exists {
		return desktopAIToolResult{}, readErr
	}
	if err := prepared.CheckBaseline(before, exists); err != nil {
		return desktopAIToolResult{}, err
	}
	if prepared.Content != content || prepared.Path != remotePath || prepared.ServerID != serverID {
		return desktopAIToolResult{}, errors.New("prepared file does not match this operation")
	}

	info, err := s.sftpService.WriteFileContext(ctx, DesktopSFTPWriteFileInput{ServerID: serverID, Path: remotePath, Content: content, CreateOnly: false})
	if err != nil {
		result := desktopAIFileMutationError("写入文件", info, err)
		if info.Operation != nil && info.Operation.Status == "succeeded" {
			result.Artifact = prepared
		}
		return result, nil
	}
	actual, err := s.sftpService.ReadFileContext(ctx, DesktopSFTPPathInput{ServerID: serverID, Path: remotePath})
	if err != nil {
		result := desktopAIToolJSON("文件已写入，后续核对未完成；不要把核对失败当成写入失败并重复执行", map[string]any{"file": info, "verification_error": err.Error()})
		result.Artifact = prepared
		return result, nil
	}
	if actual != content {
		result := desktopAIToolJSON("写入请求已成功，但后续读取内容不一致；重新读取并核对变化，不自动重复写入", info)
		result.Artifact = prepared
		return result, nil
	}
	result := desktopAIToolJSON("文件已写入", info)
	result.Artifact = prepared
	return result, nil
}

func (s *desktopRemoteTools) executeDesktopAICreateDirectory(ctx context.Context, args map[string]any) (desktopAIToolResult, error) {
	if s.sftpService == nil {
		return desktopAIToolError("SFTP 服务不可用"), nil
	}
	serverID := desktopAIStringArg(args, "server_id")
	remotePath := desktopAIStringArg(args, "path")
	if serverID == "" || remotePath == "" {
		return desktopAIToolError("server_id and path are required"), nil
	}
	info, err := s.sftpService.CreateDirectoryContext(ctx, DesktopSFTPPathInput{ServerID: serverID, Path: remotePath})
	if err != nil {
		return desktopAIFileMutationError("创建目录", info, err), nil
	}
	return desktopAIToolJSON("目录已创建", info), nil
}

func (s *desktopRemoteTools) executeDesktopAIDeleteFile(ctx context.Context, args map[string]any) (desktopAIToolResult, error) {
	if s.sftpService == nil {
		return desktopAIToolError("SFTP 服务不可用"), nil
	}
	serverID := desktopAIStringArg(args, "server_id")
	remotePath := desktopAIStringArg(args, "path")
	if serverID == "" || remotePath == "" {
		return desktopAIToolError("server_id and path are required"), nil
	}
	info, err := s.sftpService.DeleteContext(ctx, DesktopSFTPPathInput{ServerID: serverID, Path: remotePath})
	if err != nil {
		return desktopAIFileMutationError("删除", info, err), nil
	}
	return desktopAIToolJSON("文件或目录已删除", info), nil
}

func (s *desktopRemoteTools) executeDesktopAIGetSystemInfo(ctx context.Context, args map[string]any) (desktopAIToolResult, error) {
	if s.monitorService == nil {
		return desktopAIToolError("监控服务不可用"), nil
	}
	serverID := desktopAIStringArg(args, "server_id")
	if serverID == "" {
		return desktopAIToolError("server_id is required"), nil
	}
	snapshot, err := s.monitorService.CollectContext(ctx, DesktopMonitorCollectInput{ServerID: serverID, TimeoutMs: 30000})
	if err != nil {
		return desktopAIToolError("获取系统信息失败: " + err.Error()), nil
	}
	payload := map[string]any{
		"system_info":    snapshot.SystemInfo,
		"cpu":            snapshot.CPU,
		"memory":         snapshot.Memory,
		"network":        snapshot.Network,
		"disks":          snapshot.Disks,
		"docker":         snapshot.Docker,
		"ssh_latency_ms": snapshot.SSHLatency,
		"collected_at":   snapshot.CollectedAt,
	}
	return desktopAIToolJSON("系统信息", payload), nil
}
