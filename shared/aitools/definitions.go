package aitools

// Definition describes a tool independently of its host and permission policy.
type Definition struct {
	Name        string
	DisplayName string
	Description string
	Parameters  map[string]interface{}
}

// Definitions returns fresh schemas so host-specific changes do not leak into
// other registries, automation credentials, or terminal scopes.
func Definitions() []Definition {
	return []Definition{
		{
			Name:        "list_servers",
			DisplayName: "列出服务器",
			Description: "列出当前可访问的服务器。返回服务器列表，包含ID、名称、主机地址、状态等信息。",
			Parameters:  map[string]interface{}{"type": "object", "properties": map[string]interface{}{}, "required": []string{}},
		},
		{
			Name:        "get_server_info",
			DisplayName: "获取服务器信息",
			Description: "获取指定服务器的详细信息，包括主机地址、端口、用户名、状态、操作系统等。",
			Parameters: map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"server_id": map[string]interface{}{
						"type":        "string",
						"description": "服务器ID",
					},
				},
				"required": []string{"server_id"},
			},
		},
		{
			Name:        "get_server_context",
			DisplayName: "获取服务器运维档案",
			Description: "获取当前服务器可授权访问的运维档案层。档案按全局、分组、服务器顺序返回，未授权层不会出现在结果中。",
			Parameters: map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"server_id": map[string]interface{}{"type": "string", "description": "服务器ID"},
				},
				"required": []string{"server_id"},
			},
		},
		{
			Name:        "propose_server_context",
			DisplayName: "提交运维档案更新提案",
			Description: "为指定服务器提交运维档案（Markdown）更新提案，供用户在「运维档案 → 待核实」中审核应用，不会直接覆盖原档案。提交前应先调用 get_server_context 读取现有档案并在其基础上合并更新，严禁写入密码、私钥或令牌。",
			Parameters: map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"server_id": map[string]interface{}{
						"type":        "string",
						"description": "服务器ID",
					},
					"content_markdown": map[string]interface{}{
						"type":        "string",
						"description": "合并后的完整服务器运维档案 Markdown 正文（保留有效人工约定，严禁包含任何密码、私钥或令牌）",
					},
					"reason": map[string]interface{}{
						"type":        "string",
						"description": "简短说明本次新增或更新了哪些运维事实与约定（最多 256 字节）",
					},
					"base_version": map[string]interface{}{
						"type":        "integer",
						"minimum":     0,
						"description": "可选：从 get_server_context 读取到的当前服务器层版本号；首次建档时可省略或传 0",
					},
				},
				"required": []string{"server_id", "content_markdown", "reason"},
			},
		},
		{
			Name:        "execute_command",
			DisplayName: "执行命令",
			Description: "在指定服务器上执行Shell命令。返回命令输出结果。",
			Parameters: map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"server_id": map[string]interface{}{
						"type":        "string",
						"description": "要执行命令的服务器ID",
					},
					"command": map[string]interface{}{
						"type":        "string",
						"description": "要执行的Shell命令",
					},
					"timeout": map[string]interface{}{
						"type":        "integer",
						"description": "命令执行超时时间（秒），默认60秒，最大300秒",
						"default":     60,
					},
				},
				"required": []string{"server_id", "command"},
			},
		},
		{
			Name:        "list_directory",
			DisplayName: "列出目录",
			Description: "列出服务器上指定目录的内容，包括文件和子目录。按名称排序分页返回；结果含 next_offset 时用它继续读取。",
			Parameters: map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"server_id": map[string]interface{}{
						"type":        "string",
						"description": "服务器ID",
					},
					"path": map[string]interface{}{
						"type":        "string",
						"description": "目录路径，默认为登录用户的主目录",
					},
					"offset": map[string]interface{}{
						"type":        "integer",
						"minimum":     0,
						"description": "跳过的条目数，默认 0",
					},
					"limit": map[string]interface{}{
						"type":        "integer",
						"minimum":     1,
						"description": "本页最多返回条目数，默认 100；内容超过约 48 KiB 时提前结束本页",
					},
				},
				"required": []string{"server_id"},
			},
		},
		{
			Name:        "read_file",
			DisplayName: "读取文件",
			Description: "读取服务器上指定文本文件（最大 2 MiB）。按行分段返回，结果包含总行数和 sha256；未读完时用提示的 start_line 继续读取。单行超过 48 KiB 时明确报错，不会跳过该行。",
			Parameters: map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"server_id": map[string]interface{}{
						"type":        "string",
						"description": "服务器ID",
					},
					"path": map[string]interface{}{
						"type":        "string",
						"description": "文件路径",
					},
					"start_line": map[string]interface{}{
						"type":        "integer",
						"minimum":     1,
						"description": "起始行号，从 1 开始，默认 1",
					},
					"max_lines": map[string]interface{}{
						"type":        "integer",
						"minimum":     1,
						"description": "最多返回行数，默认 100；内容超过约 48 KiB 时在整行处提前结束",
					},
				},
				"required": []string{"server_id", "path"},
			},
		},
		{
			Name:        "write_file",
			DisplayName: "写入文件",
			Description: "向服务器写入最多 2 MiB 的 UTF-8 文本。修改文件优先使用此工具：记录真实原文件和提议内容供用户查看对比，执行前核对原内容，变化时停止写入。会话文件使用 create_artifact。",
			Parameters: map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"server_id": map[string]interface{}{
						"type":        "string",
						"description": "服务器ID",
					},
					"path": map[string]interface{}{
						"type":        "string",
						"description": "文件路径",
					},
					"content": map[string]interface{}{
						"type":        "string",
						"description": "要写入的内容",
					},
					"expected_sha256": map[string]interface{}{
						"type":        "string",
						"description": "可选：read_file 返回的 sha256。文件当前内容与之不同或已删除时拒绝写入",
					},
				},
				"required": []string{"server_id", "path", "content"},
			},
		},
		{
			Name:        "create_directory",
			DisplayName: "创建目录",
			Description: "在服务器上创建目录。支持递归创建。",
			Parameters: map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"server_id": map[string]interface{}{
						"type":        "string",
						"description": "服务器ID",
					},
					"path": map[string]interface{}{
						"type":        "string",
						"description": "目录路径",
					},
				},
				"required": []string{"server_id", "path"},
			},
		},
		{
			Name:        "delete_file",
			DisplayName: "删除文件",
			Description: "删除服务器上的文件或目录。目录会被递归删除。",
			Parameters: map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"server_id": map[string]interface{}{
						"type":        "string",
						"description": "服务器ID",
					},
					"path": map[string]interface{}{
						"type":        "string",
						"description": "文件或目录路径",
					},
				},
				"required": []string{"server_id", "path"},
			},
		},
		{
			Name:        "get_system_info",
			DisplayName: "系统信息",
			Description: "获取服务器的系统信息，包括 CPU、内存、磁盘、网络和 Docker 概况。",
			Parameters: map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"server_id": map[string]interface{}{
						"type":        "string",
						"description": "服务器ID",
					},
				},
				"required": []string{"server_id"},
			},
		},
	}

}
