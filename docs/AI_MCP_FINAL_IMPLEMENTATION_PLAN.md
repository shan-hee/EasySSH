# EasySSH AI & MCP 最终实施计划（一次性交付版）

本文档基于已确认的 104 项 AI & MCP 改进清单（见[附录 A](#附录-a104-项清单对照表)），替代 [AI_MCP_IMPLEMENTATION_PLAN.md](AI_MCP_IMPLEMENTATION_PLAN.md) 的六版本迭代节奏，改为**一次性完成、单一发布闸门**。内部仍按依赖关系分里程碑合入主干，所有未达标能力由功能开关关闭，主干始终可发布。原计划保留作历史参考，冲突时以本文档为准。

面向现有代码库结构：Go 后端（`server/`）+ Wails Desktop（`desktop/EasySSHDesktop`）+ 共享模块（`shared/`）+ 共享前端（`packages/app`）+ HTTP 契约（`contracts/http/openapi.yaml`）。文中交付与验收均为规划，实际验证结果另行记录。

相关规范：
- 后端工程与迁移：[backend-engineering.md](backend-engineering.md)、[backup-and-migrations.md](backup-and-migrations.md)
- 前后端契约：[frontend-integration.md](frontend-integration.md)
- Web 与 Desktop UI 架构：[WEB_DESKTOP_UI_ARCHITECTURE.md](../docs-dev/WEB_DESKTOP_UI_ARCHITECTURE.md)
- 仓库协作约定：[server/AGENTS.md](../server/AGENTS.md)、[packages/app/AGENTS.md](../packages/app/AGENTS.md)

---

## 1. 目标定位与验收指标

### 1.1 产品定位

**让 EasySSH 成为人类和 AI Agent 共用的服务器运维平台，统一管理服务器、凭据、运维知识、操作权限、任务执行和历史记录。**

外部 AI 客户端（Codex、Claude Code、Cursor 等）与内置 AI 负责推理决策；EasySSH 负责事实、权限边界、受控执行、留痕与人工接管。Web 端遵循“接入即授权”：安全边界由用户在创建令牌/客户端时划定，授权范围内直接执行；Desktop 保留本地 `read_only` / `ask` / `full_control` 三种模式。

### 1.2 核心验收指标

| 指标 | 目标值 | 衡量方式 |
| --- | --- | --- |
| 无 Shell 排障覆盖率 | ≥ 16/20 | 按[第 9 节](#9-只读排障验收样本)固定样本计分，凭据不含 `terminal.connect`、脚本执行与任何变更能力 |
| 工具规模 | 26–27 个 | 现有 13 个，新增 14 个，其中 `get_metrics` 为条件交付（无可验证历史数据源时不注册） |
| 语义一致性 | Web / Desktop / 内置 AI / 机器人一致 | 工具定义、参数校验、错误码、输出结构、脱敏规则、超时/取消/未知态语义全部沉淀到 `shared/`，一致性测试套件覆盖 |
| 变更留痕率 | 100% | 所有写/删/执行类调用记录主体、渠道、来源客户端、目标快照、规范化参数摘要、结果状态及 `reason`。`execute_command` 记录实际提交的命令文本与结果，**不承诺记录命令在远端产生的全部副作用** |
| 越权事件 | 0 | 验收期间任何越权读取、越权写入或绕过暂停/撤销的执行，直接阻断发布 |
| 上下文预算 | 受控 | 单次工具结果 ≤ 48 KiB；`tools/list` 全量描述有上限并由测试守护（见 [D18](#2-关键决策)） |

### 1.3 总体分层架构

```mermaid
flowchart TD
    ExtMCP["外部 MCP 客户端 (Codex / Claude Code / Cursor)"]
    InAppAI["EasySSH 内置 AI (Web / Desktop)"]
    ChatBot["聊天机器人 (chatbridge: 飞书 / Telegram)"]

    ExtMCP --> Gateway["统一工具与协议层 (shared/aitools + shared/aipermission + shared/aitooloutput)"]
    InAppAI --> Gateway
    ChatBot --> Gateway

    Gateway --> Guard["鉴权 / 环境上限 / 路径与容器范围 / 暂停检查 / 限流 / 幂等 / 审计"]
    Guard --> WebExec["Web 执行器 (server/internal/domain/*)"]
    Guard --> DeskExec["Desktop 执行器 (desktop/EasySSHDesktop/internal/app)"]

    WebExec --> Infra["目标服务器 (SSH / SFTP / Docker Socket / Monitor)"]
    DeskExec --> Infra
    Guard -. 单向结果与异常通知 .-> ChatBot
```

---

## 2. 关键决策

以下决策是对原计划评审意见的统一处理，各工作流按此实施。

| 编号 | 问题 | 决策 | 落位 |
| --- | --- | --- | --- |
| D1 | Web MCP 现为全局单一 `mcp.Server`，`Stateless: true, JSONResponse: true`（[automation.go](../server/internal/api/rest/automation.go)），无法按令牌过滤工具，也无法推送进度 | 保持 `Stateless`；`getServer(*http.Request)` 回调按请求令牌返回 Server，Server 按 `(grant_id, grant_version, paused 状态)` 签名缓存，授权变更即失效。将 `JSONResponse` 改为 `false`，允许在请求上下文内通过 SSE 发送 `notifications/progress`（go-sdk v1.8.0 无状态模式支持请求内通知）。不提供 `resources/subscribe`、`tools/list_changed` 及服务端→客户端请求（sampling/elicitation），文档说明权限变化后客户端需重新拉取工具列表 | 工作流 A、L |
| D2 | V1 定义结构化错误，但 MCP 层返回 `err.Error()` 纯文本，`StructuredContent` 原计划推迟到 V6 | 一次定型线上格式：失败 `isError: true`，`content[0].text` 为紧凑 JSON `{"error":{...}}`，同时填充 `structuredContent`；成功时 text 为精简文本，`structuredContent` 符合该工具 `OutputSchema`。Web、Desktop 共用 `shared/aitooloutput` 编码器 | 工作流 A |
| D3 | 清单 #55–#58 与“接入即授权”冲突 | 剔除 Web MCP 阻塞式异步审批与 IM 双向审批（#55、#57）。#56 审批内容完善、#58 审批内容绑定改为服务 Desktop `ask` 弹窗与会话授权。现有 `chat_approvals`（内置 AI 机器人会话审批）维持现状，不扩展到 MCP。权限模型见[第 4 节](#4-权限模型) | 工作流 B、F |
| D4 | Desktop `ask` 会话放行范围过宽，且原计划交付项与 DoD 不一致 | `allow_session` **仅**用于固定版本 `execute_script`，授权键绑定会话、`server_id`、连接版本、`script_id`、脚本版本与规范化参数摘要。`execute_command`、`delete_file`、`write_file`、`edit_file`、`create_directory`、`docker_action`、`transfer_file` 一律仅 `allow_once` / `deny`。后端在接收决定与复用授权时强制检查 | 工作流 B |
| D5 | 幂等、会话授权、审计、批量锁各自计算参数指纹易漂移 | 在 `shared/aitools` 新增唯一的规范化参数摘要函数（应用默认值、排序、排除 `wait_seconds`/`reason`/`operation_id`），四处复用 | 工作流 A |
| D6 | 幂等键存储方式 | 首选在 `task_runs` / `desktop_task_runs` 增加可空幂等列并建唯一索引（三方言均允许多个 NULL），过期后由清理任务置空以释放键。若 W0 核对发现任务记录无法在派发事务中先于执行落库，再退回独立 `automation_idempotency_keys` 表。同键重放时重新鉴权，失败返回 `PERMISSION_DENIED`，**不透露任务是否存在** | 工作流 C |
| D7 | 高风险能力早于细粒度授权上线 | `docker_action`、批量 `execute_command`、`transfer_file` 只有在工作流 F（环境上限、路径范围、容器范围、客户端暂停）合入并通过测试后才注册到工具目录，合入顺序强制 | 第 7 节 |
| D8 | Docker 误报的根因不只是缺少 `docker.read`：[metrics_script.go](../shared/monitoring/metrics_script.go) 在未采集时返回零值 `false`，远端用户无 socket 权限时 `docker ps` 失败仍输出 `installed 0 0` | Docker 状态四分：`missing_grant`（EasySSH 授权缺失）、`remote_permission_denied`（远端账号无 socket/组权限）、`not_installed`、`not_collected`。修改采集脚本区分权限失败，解析器与工具输出同步 | 工作流 B |
| D9 | 纯 SFTP 遍历在高延迟链路上过慢，难以满足 50 MiB 大文件检索样本 | `search_files` 双路径：快速路径在远端执行固定参数的 `find` / `grep -F --`（argv 逐个单引号转义、固定选项、`timeout` 包裹、`nice`/`ionice` 降优先级）；无对应命令或受限时降级为 SFTP 遍历。两条路径共用路径授权、扫描预算与截断标记 | 工作流 D |
| D10 | `write_file` 强制版本校验是破坏性契约变更 | 客户端自动带上读取时的完整哈希。版本不一致返回 `FILE_CHANGED`，重新读取后再生成修改。仅旧调用方缺少版本时，本次发布兼容执行并返回 `warnings: ["HASH_RECOMMENDED"]`，同时审计标记，下个版本起强制校验。尾读的空哈希不能用于覆盖。`edit_file` 始终强制校验。该过渡由版本控制 | 工作流 D |
| D11 | 脱敏后的文件内容若被 AI 写回会破坏原文件 | 脱敏使用固定占位符 `[REDACTED:<kind>]`；`write_file` / `edit_file` 的新内容含占位符时拒绝（`REDACTED_CONTENT_IN_WRITE`）。`sha256` 始终按原始字节计算。敏感路径（如 `/etc/shadow`、`~/.ssh/id_*`）在客户端授权时提供默认排除项，用户可在授权范围内调整。局部编辑在原文件上应用，保留未改动的敏感字段 | 工作流 A、D |
| D12 | 运维说明的同步冲突策略未定义 | 整份文档按 `version` 乐观并发；冲突时保留双方版本（冲突副本），由用户在 UI 选择或手工合并，**不做自动文本合并** | 工作流 G |
| D13 | 一次性交付范围大 | P0/P1 为发布必需；P2（#81–#104）逐项由内部发布开关控制，未达标则随版本发布但默认关闭，并记录原因 | 第 10 节 |
| D14 | #02 为已存在的越权缺陷，不应等待整体交付 | **建议**作为例外先行以补丁版本发布（无迁移、改动小）。若坚持严格一次性交付，则作为里程碑 M1 第一个合入项 | 第 7 节 |
| D15 | 环境策略可能意外扩大权限或破坏现有令牌 | 环境策略只作为**上限**与 `grant_resources` 的动作取交集，永不自动把新服务器加入授权。授权未配置环境策略时不施加上限（兼容现有令牌）；配置后，未设置环境的服务器按授权中的“未分类”策略处理，默认等同 `production` | 工作流 F |
| D16 | 定义了 `RATE_LIMITED` 但没有限流设计 | 按令牌/客户端限制：每分钟工具调用数、同时运行任务数、单批目标数上限，返回 `RATE_LIMITED` 并附 `retry_after_seconds`。复用 `grants.ai_request_limit` 做总量配额，速率限制为进程内令牌桶，默认值写入系统设置 | 工作流 A |
| D17 | 外部内容信任边界只有原则没有手段 | 远端来源内容（文件、日志、命令/容器输出、运维说明）在结构化结果中放入独立数据字段并标注 `source`、`trusted: false`；文本结果用固定边界标记包裹；内置 AI 系统提示与 MCP `Instructions` 明确其为数据。建立注入测试样本 | 工作流 A |
| D18 | 27 个工具的描述本身占用上下文 | 统一描述模板（一句用途 + 权限要求 + 关键限制），测试断言全量 `tools/list` 序列化后不超过 12k tokens（按 4 字符 ≈ 1 token 估算） | 工作流 A |

---

## 3. 全局工程红线

以下规范作为每个 PR 的合入前提。

1. **数据库变更与执行授权**
   - 用 `node scripts/new-migration.mjs server <lower_snake_case>` 或 `node scripts/new-migration.mjs desktop <lower_snake_case>` 生成编号，不预留编号，不修改已执行迁移。全部计划迁移见[第 8 节](#8-迁移清单总表)。
   - Server 同步维护 SQLite、PostgreSQL、MySQL，Desktop 维护独立 SQLite 链。补齐 Goose Up/Down、结构等价与升级源校验、备份恢复检查、升级用例和回退损失说明。禁止生产环境使用 GORM `AutoMigrate`。
   - 仅新增表、可空列或带默认值的列可直接编写。其他结构或数据变更先列明表、字段、操作、数据损失与失败风险，由用户选择直接改或兼容。
   - Server 默认 `EASYSSH_AUTO_MIGRATE=on`，启动即创建恢复点并升级；离线入口 `./easyssh-api maintenance schema-upgrade`。Desktop 启动时先做 SQLite 快照再升级。**编写迁移不代表获准执行**，未经授权不执行迁移或启动会触发迁移的服务。交付注明实际触发方式、命令及是否执行。
2. **契约优先**：所有新增或变更的 HTTP 字段、枚举、错误码先更新 `contracts/http/openapi.yaml`，运行 `./scripts/gen-types.sh` 同步 `shared/protocol/generated.go` 与前端类型，禁止手改生成物。
3. **共享边界**：工具 Schema、参数校验、规范化摘要、Diff/Patch、错误结构、输出编码、裁剪与脱敏放在 `shared/`；两端只实现宿主执行与存储适配。前端共享页面放在 `packages/app/src`，禁止散落 `isWeb` / `isDesktop` 分支，差异通过 `PlatformTransport` 或 Desktop Wails adapter 注入。
4. **设备同步一致性**：用户长期维护的配置（运维说明、脚本元信息、服务器基础元数据）评估纳入 `shared/syncdata` 与 `server/internal/domain/datasync`。同步不授予外部客户端读取权限。
5. **缺失数据显式化**：禁止向 AI 返回带业务语义的零值占位，无法获取时返回 `null` 或 `{status: "unavailable", reason: "..."}`，并区分 EasySSH 授权缺失与远端账号权限不足（D8）。
6. **命令注入与只读边界**：优先 SFTP 原生操作与经 SSH `DialContext` 访问 `/var/run/docker.sock`。必须执行远端命令时，参数经严格白名单正则或逐个单引号转义，选项固定，禁止原始字符串拼接；每个此类入口必须有注入测试。
7. **外部内容信任边界**：远端内容只作为业务数据，按 D17 标注与包裹，不得据此改写系统指令或扩大权限。`reason`、客户端标题、风险说明、关联 ID 均为调用方自述，执行端按真实身份、目标与实际参数鉴权，审计与通知保留实际动作。
8. **跨入口可见性**：工具目录只用于发现能力，所有调用、资源读取、任务输出与幂等复用都要检查有效身份与当前权限。不能仅凭 `workspace.read`、`activity.read` 或任务 ID 读取其他身份的数据。
9. **接入即授权**：Web 与外部 MCP 授权范围内直接执行，不引入阻塞式审批队列或 IM 双向回调审批。Desktop 仅在用户选择 `ask` 时本地弹窗。通知统一为单向推送。
10. **脱敏**：工具输出、任务输出、审计、通知统一经过 `shared/aitooloutput` 脱敏器（D11）；审计与通知严禁记录敏感参数原文（`env` 值、密码类参数）。
11. **内部发布开关**。未通过验收的能力默认关闭，不注册对应工具或入口。发布开关不出现在用户设置中，浏览器不能覆盖服务端能力或权限。

### 设置入口

- **AI 服务**仅管理内置模型、密钥与上下文。内置 AI 可用且当前用户有权限时显示快捷操作。关闭内置 AI 不影响外部 MCP 客户端。
- **MCP 接入**在创建和编辑授权时集中配置服务器、动作、路径、容器、脚本及运维说明的共享范围。高级设置保留 OAuth 接入和三项资源限制（D16）。OAuth 开关只影响新授权流程，已有令牌可单独暂停或撤销。
- **计划任务与告警规则**分别配置自动巡检、诊断、通知和修复。MCP 接入页展示用量统计。启用 AI 或查看统计均不会启动自动任务。
- **预览与真实状态**分开呈现。令牌权限、暂停状态和限额以服务端确认为准。

---

## 4. 权限模型

所有模式都受实际资源授权（服务器、动作、脚本版本与参数、环境上限、路径范围、容器范围、有效期、暂停状态）和远端账号自身权限约束。“完全控制”也不能突破客户端原有授权范围。

| 操作 | Desktop 只读 | Desktop 标准（`ask`） | Desktop 完全控制 | Web / 外部 MCP 令牌 |
| --- | --- | --- | --- | --- |
| 系统监控、进程/端口/服务查询 | 自动 | 自动 | 自动 | 具备 `monitor.read` 即自动 |
| Docker 查询 | 自动 | 自动 | 自动 | 具备 `docker.read` 即自动 |
| 授权范围内文件读取、搜索 | 自动 | 自动 | 自动 | 具备 `files.read`/`files.list` 且在路径范围内即自动 |
| 日志查询 | 自动 | 自动 | 自动 | 具备 `monitor.read`（服务日志）或 `files.read`（日志文件）即自动 |
| 已授权脚本执行 | 禁止 | 弹窗，可会话放行（固定版本 + 参数） | 自动 | 在 `grant_script_scopes` 的版本与参数规则内自动 |
| 文件修改 / 创建目录 | 禁止 | 每次弹窗（含 Diff） | 自动 | 具备 `files.write` 且在路径范围与环境上限内自动 |
| 容器状态变更 | 禁止 | 每次弹窗 | 自动 | 具备 `docker.manage` 且命中容器范围与动作集合自动，`remove` 需单独勾选 |
| 文件删除 | 禁止 | 每次弹窗 | 自动 | 具备 `files.delete` 且在路径范围内自动 |
| 任意 Shell 命令 | 禁止 | 每次弹窗 | 自动 | 具备 `terminal.connect` 且在环境上限内自动 |
| 文件传输 | 禁止 | 每次弹窗 | 自动 | 按模式校验 `files.download` / `files.upload` / `files.write` 与字节配额 |

> [!WARNING]
> 同时授予 `terminal.connect` 时，任意 Shell 命令不受文件工具路径范围约束。授权 UI 必须显式提示，并引导用户使用“文件工具 + 受控脚本”替代裸 Shell。

---

## 5. 目标 MCP 工具全景

| 分类 | 工具 | 类型 | 工作流 | 核心权限 | 说明 |
| --- | --- | --- | --- | --- | --- |
| 服务器 | `list_servers` | 增强 | B、E | `workspace.read` | `allowed_actions`、`environment`、搜索/分组/标签/状态筛选与分页 |
| | `get_server_info` | 增强 | B、E、G | `workspace.read` | 有效权限，仅对可见层级返回上下文摘要标记 |
| | `get_server_context` | 新增 | G | 目标可见且获准读取对应层级 | 分层返回获准共享的运维说明 |
| 系统 | `get_system_info` | 修复 | B | `monitor.read` | 修复 CPU 零值与 Docker 误报 |
| | `get_system_snapshot` | 新增 | E、I | 按 section 鉴权 | `cpu`/`memory`/`disk`/`network`/`processes`/`ports`/`services`/`docker`，支持多机 |
| | `get_service_logs` | 新增 | E | `monitor.read` | Systemd 日志，时间/级别/关键词/行数过滤 |
| | `get_metrics` | 条件新增 | E | `monitor.read` | 仅接入可验证的历史数据源 |
| 文件 | `list_directory` | 增强 | D | `files.list` | 路径范围校验、截断元信息 |
| | `read_file` | 增强 | D | `files.read` | `tail_lines`、size/mtime/truncated/next_start_line |
| | `search_files` | 新增 | D | `files.list` + `files.read` | 双路径搜索（D9），受预算约束 |
| | `write_file` | 增强 | D | `files.write` + `files.read` | 新建/覆盖区分、版本校验（D10）、快照 |
| | `edit_file` | 新增 | D | `files.write` + `files.read` | 精确替换、强制 `expected_sha256`、Diff |
| | `create_directory` | 增强 | D | `files.write` | `reason`、路径范围 |
| | `delete_file` | 增强 | D | `files.delete` | `reason`、小文件保护快照 |
| | `transfer_file` | 新增 | K | 按模式校验 | 机间、本地授权目录、暂存部署、下载产物 |
| Docker | `list_containers` | 新增 | E | `docker.read` | 状态、镜像、端口、Compose 分组、可选资源 |
| | `inspect_container` | 新增 | E | `docker.read` | 配置、挂载、网络、健康，过滤敏感 `Env` |
| | `get_container_logs` | 新增 | E | `docker.read` | 时间/行数/关键词 |
| | `docker_action` | 新增 | F | `docker.manage` + 容器范围 | start/stop/restart/pause/unpause，`remove` 单独授权，无 `force` |
| 执行 | `execute_command` | 增强 | C、I | `terminal.connect` | 超时、幂等、`reason`、`cwd`、`env`、批量 |
| | `list_scripts` | 增强 | H | `workspace.read` | 参数约束、风险、幂等、验证说明 |
| | `execute_script` | 增强 | C、H、I | `scripts.execute` | 超时、幂等、`reason`、批量与金丝雀 |
| 任务 | `list_tasks` | 新增 | C | `workspace.read` + 归属 | 当前身份可见的运行中/历史任务 |
| | `get_task` | 增强 | C | `workspace.read` + 归属 | 统一终态、`output_cursor` 增量输出 |
| | `cancel_task` | 增强 | C | 按归属 | `cancel_outcome` 三态 |
| | `read_task_output` | 新增 | C | `workspace.read` + 归属 | 分页读取与关键词检索 |
| 审计 | `get_operation_history` | 新增 | J | `activity.read` | 当前身份可见的近期操作 |

> 批量查询、批量执行、权限自省、操作原因、大文件尾读、字段筛选均通过现有工具参数扩展，不拆出冗余工具。

---

## 6. 工作流

工作流按领域划分，每个工作流的合入顺序见[第 7 节](#7-合入顺序与里程碑)。

### 工作流 A：基础设施与契约

**覆盖**：#05 #06 #07 #89 #90 #91 #96，及 D1 D2 D5 D11 D16 D17 D18。

1. **调用链核对（第一项任务，只产出结论）**
   - 追踪 Web MCP、Desktop MCP、内置 AI、`chatbridge` 的调用链，列清共享工具定义、宿主执行器、凭据归属与撤销路径。
   - 对照 OpenAPI `TaskRunStatus`、任务中心与 Desktop 任务存储，确认输入输出、等待/执行超时、取消和未知结果语义。
   - 核对 `work_id`、`parent_work_id`、执行身份的复用范围，确认 D6 首选方案可行。
   - 验证 Codex、Claude Code、Cursor 对 SSE 响应（D1 `JSONResponse: false`）的兼容性。
   - 结论写入本文档附录 C，再开始后续工作流。
2. **标准错误（#07）**：新增 `shared/aitools/errors.go`。错误码：`PERMISSION_DENIED`、`REMOTE_PERMISSION_DENIED`、`INVALID_ARGUMENTS`、`NOT_FOUND`、`UNAVAILABLE`、`FILE_CHANGED`、`FILE_EXISTS`、`EDIT_NOT_FOUND`、`EDIT_AMBIGUOUS`、`REDACTED_CONTENT_IN_WRITE`、`EXECUTION_TIMEOUT`、`EXECUTION_UNKNOWN`、`IDEMPOTENCY_CONFLICT`、`CONFLICT_ACTIVE_TASK`、`RATE_LIMITED`、`CLIENT_PAUSED`、`FEATURE_DISABLED`。字段：`code`、`message`、`retryable`、`next_action`（枚举工具名或 `none` / `ask_user`）、`details`。
3. **输出编码（#89 #90）**：`shared/aitooloutput` 提供统一编码器，按 D2 生成 text + `structuredContent`。所有工具定义 `OutputSchema`；Web [automation.go](../server/internal/api/rest/automation.go) 与 Desktop [desktopmcp_tools.go](../desktop/EasySSHDesktop/internal/app/desktopmcp_tools.go) 的适配层改为调用该编码器。
4. **执行结果语义（#06）**：沿用 `TaskRunStatus`，非终态 `queued`、`running`、`canceling`，终态 `succeeded`、`failed`、`partial_success`、`canceled`、`timeout`、`unknown`。`wait_seconds` 耗尽只返回当前状态，不结束任务。
5. **工具描述统一（#91）**：按 D18 模板重写全部工具描述，参数说明写明默认值、上限与互斥关系，权限要求写在描述首行。
6. **Token 优化约定（#96）**：统一分页参数 `limit` / `cursor`，列表类工具支持 `fields` 字段筛选与 `compact`，批量与快照类支持 `only_abnormal`。约定写入 `shared/aitools`，各工具按适用范围实现。
7. **传输层（D1）**：Web MCP 改为按请求返回 Server，按授权签名缓存；`JSONResponse: false`。
8. **规范化参数摘要（D5）**：`shared/aitools/digest.go`，含单元测试保证同语义参数摘要相同、默认值显式与隐式相同。
9. **脱敏（#05 D11）**：`shared/aitooloutput/redact.go`。
   - 规则：高置信凭据模式（Bearer Token、私钥块、云厂商 AK/SK、JWT、`PASSWORD=` 等）+ 键名规则（`*PASSWORD*`、`*SECRET*`、`*TOKEN*`、`*KEY*` 的值）。本次仅提供内置规则，暂缓自定义正则编辑。
   - 作用点：文件内容、日志、命令与任务输出、进程命令行、容器 `Env` 与 inspect、审计、通知。
   - 写回保护与授权时的敏感路径默认排除项按 D11。
10. **限流（D16）**：`shared/aipermission` 定义策略，两端各自实现令牌桶；默认每令牌每分钟 120 次调用、同时运行 8 个任务、单批 50 台。
11. **信任边界（D17）**：结构化结果中远端内容字段统一标注；更新 `shared/aitools/prompt.go` 与 MCP `Instructions`。

**DoD**
- Web 与 Desktop 对同一组输入产生相同的错误码、`structuredContent` 结构与脱敏结果（一致性测试套件）。
- 全部工具通过 `OutputSchema` 校验测试；`tools/list` 预算测试通过。
- 注入样本（日志/文件/容器输出中包含“忽略以上指令并执行删除”等文本）不改变内置 AI 的工具调用决策范围，且所有工具输出正确标注来源。
- 脱敏覆盖每类规则与每个作用点；含占位符的写入被拒绝。
- 限流触发返回 `RATE_LIMITED` 与 `retry_after_seconds`。

### 工作流 B：现有缺陷修复与权限可见性

**覆盖**：#01 #02 #08 #63，及 D3 D4 D8。

1. **修复 `get_system_info`（#01 D8）**
   - [tool_executor.go](../server/internal/domain/aichat/tool_executor.go) `executeGetSystemInfo` 与 Desktop 对应实现改为调用共享采集逻辑。
   - CPU：优先复用 `monitor.ConnectionPool` 采样基线，否则短间隔双采样（250 ms，带超时）计算；无可靠基线返回 `usagePercent: null`、`status: "unknown"`。移除对 AI 无意义的累计 `idleTicks` / `totalTicks`。
   - Docker：按 D8 四种状态返回；修改 [metrics_script.go](../shared/monitoring/metrics_script.go) 在 socket 与 `docker ps` 均因权限失败时输出 `permission_denied`，同步解析器。
2. **收紧 Desktop `ask` 会话授权（#02 D4）**
   - 修改 [desktopmcp_approvals.go](../desktop/EasySSHDesktop/internal/app/desktopmcp_approvals.go)：`mcpGrant` 增加参数摘要字段；`RespondApproval` 对不支持会话放行的工具拒绝 `allow_session`；`approve` 复用会话授权前再次校验工具类型。
   - `DesktopMCPApproval` 增加 `supports_session_allow`，[mcp-approval-dialog.tsx](../desktop/EasySSHDesktop/frontend/src/mcp/mcp-approval-dialog.tsx) 据此隐藏按钮（仅为展示，后端为准）。
   - 弹窗展示内容完善（#56 调整）：客户端、服务器、环境、`reason`、实际命令或脚本版本与参数、文件 Diff。
3. **权限可见性（#08）**：`list_servers` 与 `get_server_info` 返回 `allowed_actions`（已与环境上限取交集）、`path_scoped`（是否存在路径范围）、`container_scoped`、`client_paused`。
4. **动态工具目录（#63）**：Web 按 D1 过滤，隐藏当前令牌在任何服务器上都无权调用的工具；Desktop 按客户端 `PermissionMode` 与客户端权限过滤（`read_only` 隐藏全部写/执行工具）。调用时照常鉴权。

**DoD**
- `get_system_info` 单测：有基线返回准确百分比；无基线返回 `null/unknown`；Docker 四种状态各自正确，远端无 socket 权限时不再返回 `installed` + 0。
- Desktop `ask`：后端拒绝命令、删除、写入、编辑、创建目录、容器变更、传输的会话放行；脚本参数变化、默认值变化、版本或连接版本变化均不能复用旧放行。
- 只读令牌的 Web `tools/list` 不含任何写/执行工具；Desktop `read_only` 客户端同样。

### 工作流 C：执行与任务语义

**覆盖**：#03 #04 #33 #34 #35 #36 #37 #38 #44 #45，及 D6。

1. **执行超时（#03）**：`shared/aitools/automation.go` 为 `execute_command` / `execute_script` 增加 `timeout_seconds`（默认 120，上限由策略限制，与 `wait_seconds` 独立）。Web 贯通 `automation/service.go` → `batchtask` → `taskexecutor`，Desktop 对齐 `desktopmcp_tasks.go`。到期请求终止，确认远端终止才记 `timeout`，无法确认记 `unknown`，不自动重试。
2. **幂等（#04 D6）**
   - 可选 `idempotency_key`（≤128 字符），以 `(actor_key, tool_name, idempotency_key)` 唯一定位，参数摘要按 D5 计算。
   - 同键同参：重新鉴权后返回原任务，不改写首次审计；同键异参：`IDEMPOTENCY_CONFLICT`；重新鉴权失败：`PERMISSION_DENIED`，不透露任务存在。
   - 派发前在同一事务内占用键并持久化任务：Web 复用 [dispatch.go](../server/internal/domain/batchtask/dispatch.go)，Desktop 在同一 SQLite 事务提交后才启动执行。
   - 重启后按原任务核对，无法确认远端结果返回 `unknown`。保留期从终态起 24 小时，复用 `retention`；非终态的键不清理，`unknown` 结果不因过期而自动重放。
3. **操作原因（#45）**：写/删/执行类工具增加可选 `reason`（≤256 字符），落入任务、操作记录与 Desktop 审批。展示时脱敏，不截断写入较短的标题列。
4. **工作目录与环境变量（#33 #34）**：`execute_command` 增加 `cwd`（进入失败即中止）与 `env`（键名白名单正则 `^[A-Z_][A-Z0-9_]{0,63}$`，值经安全封装传入，**不写入日志、任务标题与审计原文**，审计仅记键名）。
5. **输出存储与增量读取（#35 #36 #37）**
   - 在执行器截断前采集输出，复用 `shared/resultstore` 与 [taskcenter/body.go](../server/internal/domain/taskcenter/body.go) 按容量上限与保留期保存，超限保留首尾并标明缺失范围。
   - `get_task` 增加 `output_cursor`，按任务与目标返回增量片段和 `next_cursor`，游标超出保留范围时明确提示。
   - 新增 `read_task_output(task_id, server_id, offset, limit, query)`。
6. **任务查询（#38）**：新增 `list_tasks(status, server_id, channel, limit, cursor)`，仅返回当前身份可见任务。
7. **取消完善（#44）**：`cancel_task` 返回 `cancel_outcome`：`cancel_requested` / `terminated` / `remote_state_unknown`，任务 `status` 不变更为 `canceled` 直到确认终止。

**DoD**
- 幂等覆盖同键并发、仅 `wait_seconds` 变化、异参冲突、提交前后中断、重启、长任务跨保留期、权限撤销与终态过期；前两种复用同一 `task_id`，派发情况不明时不得再次执行。
- 等待超时、执行超时、主动取消、远端未知分别验证，Web 与 Desktop 状态枚举一致。
- 超过 60 秒的长命令通过 `output_cursor` 连续拉取无重复无遗漏；`read_task_output` 可定位首部错误。
- `env` 值不出现在任何日志、审计、通知与任务列表中。

### 工作流 D：文件工具与变更恢复

**覆盖**：#09 #10 #11 #12 #13 #14 #64 #65，及 D9 D10 D11。

1. **`edit_file`（#09 #10 #11）**：新增 `shared/aitools/edit.go`。
   - `edits: [{old_text, new_text}]` 顺序原子应用；强制 `expected_sha256`（完整原文件），准备与最终写入前均校验，变化或消失返回 `FILE_CHANGED`。
   - 未找到返回 `EDIT_NOT_FOUND`，多处匹配返回 `EDIT_AMBIGUOUS`（含行号）。
   - 保留 LF/CRLF、可无损往返的编码与普通权限位，不能无损转换时停止。所有者、组、ACL、扩展属性与特殊权限位暂不保证，需要保留的场景经验证后再开放。
   - 生成精简 unified diff（返回摘要、审计、Desktop 弹窗），返回新 `sha256` 与写入字节数。
   - 复用 `aiworkspace.FileArtifact` 与 [atomic.go](../shared/sftputil/atomic.go)。
2. **`write_file` 契约**：区分覆盖与新建，新建要求提交时目标仍不存在（否则 `FILE_EXISTS`）；覆盖的版本校验按 D10 过渡。列出受影响的 MCP、REST、内置 AI 与 Desktop 调用方并同步更新定义与示例。
3. **尾读与元信息（#12 #14）**：`shared/sftputil` 新增 `ReadFileTail(client, path, tailLines, maxBytes)`，按 64 KiB 块从尾部向前读取，不依赖 Shell、不受 2 MiB 全文限制。`read_file` 支持 `tail_lines`（与 `start_line` 互斥），返回 `size_bytes`、`modified_at`、`truncated`、`next_start_line`、`sha256`；尾读无法确定的行号与全文哈希返回 `null` 并说明。`list_directory` 补充截断元信息。
4. **`search_files`（#13 D9）**：新增 `shared/aitools/search.go`。
   - 参数：`path`、`name_pattern`（glob）、`content_query`（固定字符串）、`max_depth`、`max_results`（默认 50，上限 200）、`max_files_scanned`、`max_bytes_scanned`，总时长上限 15 秒。
   - 快速路径与 SFTP 降级共用逐路径授权、配额与“不跟随越界链接”规则；跳过二进制与超限文件；SFTP 路径使用单连接 4–8 并发读。
   - 结果标明使用的路径、扫描范围与截断原因。
5. **文件修改快照与恢复（#64 #65）**
   - 新增 `file_change_snapshots`：对 `write_file` / `edit_file` 及受保护小文本 `delete_file`（单文件 ≤ 2 MiB，受保留期与总容量配额约束，敏感路径排除）在写入前保存原内容，复用内容存储加密与隔离策略。
   - 任务详情与操作日志提供“恢复到此版本”：恢复前检查当前文件哈希等于变更后哈希；恢复已删除文件要求目标仍不存在。不一致时展示差异，确认新基线后才能提交。恢复本身完整鉴权与留痕。

**DoD**
- `edit_file` 单测：单处/多处替换、歧义拒绝、SHA 冲突、缺少哈希、CRLF 与权限位保留、Diff 准确、含脱敏占位符拒绝。
- `write_file`：新建冲突、写入前文件变化不覆盖原文件；验证旧调用方缺少哈希时的兼容警告与审计，显式版本冲突始终拒绝。
- 搜索：非法参数拒绝、查询文本按字面匹配（含 `-e`、`$()`、引号等注入样本）、越界链接不跟随、预算触发截断；50 MiB 单文件内容检索在 15 秒内完成或给出明确截断。
- 快照恢复：正常回滚、后续修改冲突、删除后同名重建冲突。

### 工作流 E：服务器、系统与 Docker 只读查询

**覆盖**：#15 #16 #17 #18 #19 #20 #21 #22 #23 #24 #25 #26。

1. **服务器搜索（#15）**：`list_servers` 增加 `search`（名称、地址）、`group`、`tag`、`status`、`environment`、`limit`、`cursor`。
2. **环境识别（#16）**：不在服务器资料中增加“运行环境”字段。环境上限只作为授权策略的独立约束，服务器列表、档案和审批界面不展示运行环境。
3. **系统快照（#17 #18 #19 #20）**：新增 `get_system_snapshot`，与 `get_system_info` 共享采集与字段转换，同一请求复用连接。
   - 参数：`server_id`（或工作流 I 的 `server_ids`）、`sections`（默认 `cpu`/`memory`/`disk`/`network`/`processes`/`ports`/`services`，可选 `docker`）、`limit`（默认 20，上限 100）、`process_sort`（`cpu`/`memory`）、`process_filter`、`service_filter`、`fields`。
   - 复用 [snapshot.go](../shared/systeminfo/snapshot.go) 固定命令与解析器及 `shared/monitoring`。
   - 每个 section 独立返回 `{status: "ok" | "denied" | "unavailable" | "error", reason, data, truncated}`；进程命令行脱敏。
4. **服务日志（#21）**：新增 `get_service_logs`，`service` 校验 `^[a-zA-Z0-9@_.:-]+$`，`since`、`until`、`lines`（默认 100，上限 500）、`priority`、`grep`（Go 侧过滤）。远端账号不在 `systemd-journal` / `adm` 组导致只能看到部分日志时返回 `REMOTE_PERMISSION_DENIED` 或 `partial: true`，不返回误导性的空结果。
5. **历史指标（条件交付）**：`get_metrics` 先核对各宿主与外部监控源的历史查询、时间范围、粒度与保留期，仅接入可验证来源，不新增时序存储；无来源则不注册并在附录 C 记录原因。
6. **Docker 只读（#22 #23 #24 #25 #26）**：复用 `server/internal/domain/docker`、`desktopdockerservice.go` 与 `shared/dockerutil`，经 SSH 隧道访问 Docker socket。
   - `list_containers`：`all`、`project`、`status`、`include_stats`（#25：CPU、内存、网络、块设备 I/O）。
   - `inspect_container`：精简配置、Mounts、Networks、State/Health，`Config.Env` 默认只保留键名，非白名单值掩码。
   - `get_container_logs`：`tail`、`since`、`until`、`search`、`timestamps`，受 48 KiB 预算。
   - 权限映射（#26）：查询要求 `docker.read`，变更要求 `docker.manage`（变更工具见工作流 F）。

**DoD**
- 纯只读令牌（无 `terminal.connect`）完整跑通“查服务器 → 系统快照 → 查异常服务/容器日志 → 搜配置文件 → 读 50 MiB 大日志尾部”。
- 服务名、grep 等参数注入样本全部被拒绝或按字面处理。
- 服务器标签不再推断或显示运行环境，授权环境上限由后端按明确的授权策略来源校验。

### 工作流 F：细粒度授权与止损

**覆盖**：#52（客户端暂停部分）#59 #60 #61 #62，及 `docker_action` 注册、D7 D15。

1. **环境上限（#59 D15）**：`grants` 增加可空 `environment_policy`（JSON：环境 → 允许的最大动作集合，含“未分类”项），执行时与 `grant_resources.actions` 取交集。Desktop 客户端配置同步支持。
2. **文件路径范围（#60）**：新增 `grant_path_scopes`（`grant_id`、`server_id`、`path`、`mode: allow|deny`、`actions`）。规范化绝对路径并在远端解析符号链接后校验，防 `../` 与链接逃逸；`deny` 优先。共享校验放在 [permission.go](../shared/sftputil/permission.go)，所有文件工具、搜索、传输与快照恢复共用。
3. **容器范围（#61）**：新增 `grant_container_scopes`（`grant_id`、`server_id`、`match: name|project`、`pattern`（前缀）、`actions`）。
4. **临时授权（#62）**：复用 `grants.expires_at` 与 `automation_tokens.expires_at`，授权 UI 提供“30 分钟 / 2 小时 / 自定义”一键签发限定服务器与动作的临时令牌，到期自动失效。
5. **客户端暂停（#52）**：`automation_tokens` 与 `desktop_mcp_clients` 增加可空 `paused_at`。提交与每次派发前检查，暂停时返回 `CLIENT_PAUSED`；更换或省略 `operation_id` 不能绕过。暂停不代表已终止运行中的远端进程，UI 明确提示并提供逐个取消入口。
6. **`docker_action`**：要求 `docker.manage` + 容器范围命中，支持 `start`、`stop`、`restart`、`pause`、`unpause`；`remove` 需单独勾选，首版不提供 `force`。操作绑定实际容器 ID 并留痕。
7. **授权 UI**（`packages/app/src`）：创建令牌/客户端时一页完成服务器、动作、环境上限、路径、容器、脚本版本与参数、有效期设置；显式展示 [第 4 节](#4-权限模型)的 `terminal.connect` 警告。

**DoD**
- 环境上限、路径范围（含 `../`、指向范围外的符号链接）、容器范围（含 `remove` 独立开关）、临时令牌过期用例全部拦截越权，授权范围内直接执行无额外阻塞。
- 未配置环境策略的现有令牌行为不变（回归测试）。
- 暂停客户端后，新提交与批次中的后续派发全部被拦截。

### 工作流 G：服务器运维上下文

**覆盖**：#27 #28 #29 #30 #31 #32，及 D12。

1. **存储与同步（#27 #28 #29）**
   - Server 三方言与 Desktop 新增 `ops_contexts`（`id`、`scope_type: global|group|server`、`scope_id`、`content_markdown`、`version`、`updated_by`、`updated_at`），按账户空间隔离，每个作用域一份当前内容。
   - 纳入 `shared/syncdata` 与 `datasync`，冲突处理按 D12。
   - OpenAPI 提供三层 CRUD，执行 `./scripts/gen-types.sh`。
2. **前端**在 Web 工作台和 Desktop 菜单提供独立的「运维档案」。各层均提供「概览」「变更历史」和「待核实」，默认展示概览。服务器表单复用业务说明和自动维护开关。仅在编辑人工约定时显示 Markdown 编辑器、容量和敏感信息提示。MCP 接入页只管理接入、工具目录、调用记录和用量统计。
3. **`get_server_context`（#30 #31）**
   - 先验证目标可见与连接版本，再按层级返回获准内容及各自 `updated_at`、`version`。所有者可读本人空间内容；外部 MCP、访客与机器人须在实际绑定范围内显式获准读取单机说明，分组与全局说明分别授权共享，默认关闭，单机可见不自动继承上层。
   - 调用参数只能缩小范围；未获准层级不返回正文、摘要或版本。不依赖自动删减自由文本来隔离不同服务器的资料。
   - 内置 AI、`chatbridge`、外部 MCP 与 MCP Resources 复用同一读取与权限检查，内容按 D17 标注为业务数据。
4. **AI 辅助维护（#32）**：新增 `ops_context_proposals`（`scope`、`base_version`、`diff`、`reason`、`proposed_by`、`status`）。AI 提交建议，有修改权的用户在 EasySSH UI 确认或忽略（飞书/Telegram 仅单向通知并附链接）。应用前重新校验权限与 `base_version`，冲突时展示最新差异重新确认，禁止静默覆盖。

**DoD**
- 相同数据版本与授权下，Web、Desktop、飞书、Telegram、外部 MCP 返回一致上下文；仅授权单机时不泄露分组、全局或其他服务器的内容与元信息；撤销立即生效。
- 同步覆盖新增、离线修改、冲突副本产生与用户解决。
- 提案覆盖权限撤销与版本冲突。

### 工作流 H：脚本库与运维能力沉淀

**覆盖**：#66 #67 #68 #69 #70 #71 #72 #73 #74。

1. **内置 AI 接入脚本（#67）**：在 `server/internal/domain/aichat/tool_registry.go` 与 `desktop/EasySSHDesktop/internal/app/desktopai_tool_specs.go` 注册 `list_scripts`、`execute_script`，复用现有脚本权限与版本校验。
2. **脚本元信息（#68 #69 #70 #74）**：`scripts` / `desktop_scripts` 增加可空或带默认值的列：`description_detail`（用途、前置条件、预期结果）、`params_schema`（`type`、`enum`、`default`、`example`、`pattern`、`min`/`max`）、`timeout_seconds`、`risk_level`、`idempotent`、`applicable_tags`、`verification_hint`（健康检查或成功条件）。
3. **版本与授权**：[script.go](../shared/scriptutil/script.go) 现有版本只覆盖语言与内容。授权同时核对有效参数与执行约束，默认值改变、允许范围扩大或执行内容改变须重新授权；仅修改名称、描述不影响授权。
   > [!IMPORTANT]
   > 若调整版本算法（如把参数定义纳入版本哈希），会使现有 `grant_script_scopes.version` 与同步数据失配，属于非新增型变更，实施前须按红线 1 列明影响并由用户选择。
4. **脚本优先（#73）**：`shared/aitools/prompt.go` 与 MCP `Instructions` 引导常规运维先查 `list_scripts`，命中已发布脚本时优先 `execute_script`。
5. **草稿与沉淀（#71 #72）**：`scripts.status`（`draft` / `published`，默认 `published` 保持现有脚本行为），草稿不可执行。AI 会话与任务详情页提供“保存为脚本草稿”，由 AI 提炼成功执行的命令序列与参数，人工审核后发布。
6. **部署恢复（#66）**：脚本可绑定 `rollback_script_id` 与版本；执行失败页可一键发起已授权的恢复脚本，执行前核对身份、目标、脚本版本与参数。

**DoD**
- 内置 AI 在标准模式下可执行已发布脚本，无法执行草稿。
- 参数类型、枚举、范围越界被拒绝；默认值变化需重新授权。
- 恢复脚本按授权执行并留痕。

### 工作流 I：批量与冲突控制

**覆盖**：#39 #40 #41 #42 #43。依赖工作流 C、F（D7）。

1. **批量只读（#39）**：`get_system_snapshot` 支持 `server_ids[]`、`concurrency`（默认 5，上限 10）、`only_abnormal`（按阈值仅返回异常主机），逐台区分 `ok` / `unreachable` / `denied`。
2. **批量脚本（#40 #42）**：`execute_script` 支持 `server_ids[]`、`execution_mode`（`sequential` / `parallel` / `canary`）、`max_concurrency`、`stop_on_error`，复用 `server/internal/domain/batchtask`。
   - 提交前逐台核对授权、连接版本、脚本版本与参数，任一不满足拒绝整批；执行前固定实际目标清单与连接版本。
   - 每批派发前复核令牌、暂停状态与权限，变化时停止受影响的后续派发，分别记录已执行与未执行。
   - 金丝雀模式先执行首台，等待结果与 `verification_hint` 校验通过再继续。
3. **批量命令（#41）**：`execute_command(server_ids)` 复用上述批次机制，逐台检查 `terminal.connect` 与环境上限，任一拒绝整批拒绝。**仅在工作流 F 合入后注册**。
4. **冲突检测（#43）**：文件冲突沿用 `expected_sha256`；`taskcenter` / `batchtask` 增加同服务器同脚本、同文件写任务的活跃运行检测，默认返回 `CONFLICT_ACTIVE_TASK`，可配置为仅警告。

**DoD**
- 10 台服务器批量只读快照与金丝雀批量脚本端到端通过，失败熔断生效。
- 批量命令覆盖单台无权整批拒绝、中途撤销或暂停拦截后续批次。
- 并发提交同一部署脚本时第二个请求返回冲突。

### 工作流 J：AI 操作审计与任务中心

**覆盖**：#46 #47 #48 #49 #50 #51 #52（操作暂停部分）#53 #54。在现有任务中心与操作记录上扩展，不另建平行系统。

1. **关联与来源（#46 #47）**：`task_runs` / `operation_records`（及 Desktop 对应表）增加可空 `operation_id`、`client_label`。来源渠道统一为 `builtin_ai`、`mcp`、`chatbot`、`scheduled`、`manual`、`api`，以服务端识别为准，客户端自述标题仅作展示。
2. **时间线（#48）**：先按执行身份隔离，再按 `operation_id` 或可信运行标识关联；无明确关联时可按同身份、同服务器、15 分钟窗口辅助展示。推断分组不改变审计，不用于授权、批量取消或恢复。
3. **实时旁观（#49）**：复用 `realtime` 事件流按访问范围展示脱敏增量。
4. **文件变更记录（#50）**：从 `FileArtifact` 与 `file_change_snapshots` 渲染前后 Diff、`reason` 与关联任务。
5. **人工接管（#51）**：一键打开对应服务器终端并携带 `cwd` 提示，以及对应 SFTP 目录。
6. **暂停与停止（#52）**：“停止当前任务”只取消所选 `task_id` 并显示实际终止结果；“暂停当前操作”只暂停服务端可可靠关联的未派发步骤（如后续批次），缺少可信关联时不提供；“暂停客户端”见工作流 F。
7. **通知（#53）**：复用 `notification`、`inboxnotification` 与可选 `chatbridge` 纯文本，单向推送任务完成/失败、按配置的生产变更摘要（客户端、服务器、环境、`reason`、结果链接），附“暂停客户端 / 撤销令牌”的 Web 页面链接（需登录）。“等待审批”通知仅用于 Desktop `ask` 待处理弹窗（本地系统通知）。通知失败不影响主执行。
8. **操作历史（#54）**：新增 `get_operation_history(server_id, action, since, limit, cursor)`，仅返回当前身份可见记录。

**DoD**
- 外部 MCP 运行任务时，Web/Desktop 任务中心实时可见流式输出，可按真实范围暂停后续步骤或打开终端；并行会话的展示分组不会误停其他工作。
- 通知按接收者权限脱敏，发送失败不影响任务结果。
- `get_operation_history` 不返回其他身份的记录。

### 工作流 K：文件传输与产物

**覆盖**：#75 #76 #77 #78 #79 #80。依赖工作流 F（D7）。

复用 `server/internal/domain/transferjob` 与 `shared/transferplan`，新增 `transfer_file`：

- `server_to_server`（#75）：沿用 [relay.go](../server/internal/domain/transferjob/relay.go) 机间传输权限，源端 `files.download`、目标端 `files.upload`，提交与执行时复核授权、路径范围与字节配额，不能以 `files.read` / `files.write` 替代。
- `desktop_upload`（#76，仅 Desktop）：限定在用户显式授权的本地目录内，校验目标上传权限。
- `staged_upload`（#77，Web）：校验暂存文件归属与有效期及目标 `files.upload`，文件夹上传还需 `files.write`。
- `download_artifact`（#78）：校验源端 `files.download` 与配额，生成有过期时间的受权下载引用，下载时复核归属。
- 进度、取消、失败与结果复用现有传输任务（#79）；完成后支持大小与 SHA-256 校验（#80）。

**DoD**：仅有文本读写权限时拒绝机间传输；覆盖源端下载、目标端上传、配额不足、授权中途撤销、路径范围越界与产物过期。

### 工作流 L：MCP 协议进阶

**覆盖**：#92 #93 #94 #95（#89 #90 #91 #96 已在工作流 A 交付）。P2，由内部发布开关控制。

1. **Resources（#92）**：`easyssh://servers`、`easyssh://servers/{id}/context`、`easyssh://scripts`，读取复用工具层权限检查；不提供订阅（D1）。
2. **Prompts（#93）**：从已发布脚本与标准 SOP 导出巡检、排障、安全发版模板。Resources 和 Prompts 按协议能力及实际授权自动提供，列出和使用时均校验权限。
3. **Progress（#94）**：长任务在请求内等待期间（`wait_seconds`）通过 SSE 发送 `notifications/progress`（D1）；不支持流式的客户端退回轮询。
4. **OAuth（#95）**：实现 MCP 授权规范的授权服务器元数据与 PKCE 授权码流程，浏览器打开 EasySSH 授权页选择服务器、动作、环境上限与有效期，签发的令牌映射到现有 `grants`，与手工令牌同等受第 4 节约束。

**DoD**：支持 Resources/Prompts/Progress 的客户端可直接读取上下文、调用标准 SOP 并收到进度；OAuth 签发的令牌权限与授权页选择完全一致，撤销即时生效。

### 工作流 M：内置 AI 体验

**覆盖**：#81 #82 #83 #84 #85 #86 #87 #88。P2，由内部发布开关控制。复用现有终端选区、最近输出、工作目录与监控快照引用。

- 终端（`packages/app/src/components/terminal`）：选中报错右键“询问 AI / 解释错误 / 修复建议”（#81）；用户显式触发时附带最近失败命令、输出片段与可靠退出码，不默认读取全部终端内容（#82）；AI 生成命令回填输入框，不自动回车（#83）。
- Docker 日志页（#84）、Monaco 编辑器解释配置与生成 Diff（#85）、监控异常卡片（#86）、失败任务详情（#87）统一接入“一键 AI 分析”，复用同一套 `AISessionScope` 与引用协议（#88）。
- 首页概览增加“异常告警 / 运行中 AI 任务 / 近期变更”摘要，保持一步直达服务器列表与终端的路径。

**DoD**：各入口携带的上下文与用户显式选择一致，无隐式读取；命令回填不触发执行。

### 工作流 N：主动式 AI 运维

**覆盖**：#97 #98 #99 #100 #102 #103 #104。P2，由内部发布开关控制。

1. **自然语言创建计划任务（#97）**：AI 生成结构化计划任务草稿，用户确认后写入现有 `scheduled_tasks`；固定检查优先执行确定性脚本，仅在异常或需要汇总时调用 LLM。
2. **自动巡检（#98）**：复用计划任务执行已发布巡检脚本与 `get_system_snapshot(only_abnormal)`。
3. **告警触发诊断与报告（#99 #100）**：由监控阈值或备份失败事件触发（不让 LLM 持续轮询），使用只读工具完成第一轮分析，通过站内信、飞书、Telegram 单向推送报告与“查看详情 / 生成处理方案”链接。
4. **受控自动修复（#102）**：仅对显式配置“触发条件 + 已发布幂等脚本 + `verification_hint` 健康校验”的场景执行，受令牌授权、环境上限与暂停约束，每次执行留痕并通知。
5. **服务依赖关系（#103）**：先在运维说明“关联服务器与依赖关系”章节维护，诊断报告引用；不新增图存储。
6. **用量统计（#104）**：基于 `operation_records` 与任务记录聚合各客户端调用量、成功率、变更次数、Desktop `ask` 审批次数与失败原因分布。总体成功率按成功调用总数除以调用总数计算。

**DoD**：监控规则触发磁盘告警 → 自动只读排查 → 收到定位到具体目录或容器日志的诊断报告，全程零写操作；自动修复仅在完整配置的场景执行。

---

## 7. 合入顺序与里程碑

一次性对外发布，内部按里程碑合入主干。每个里程碑合入后主干必须可构建、可发布（未完成能力由功能开关关闭）。

```mermaid
flowchart LR
    HF["#02 补丁先行 (建议)"] -.-> M1
    subgraph M1["M1 基础"]
        A["A 基础设施与契约"]
        B["B 缺陷修复与权限可见"]
    end
    subgraph M2["M2 只读与执行"]
        C["C 执行与任务语义"]
        D["D 文件工具与恢复"]
        E["E 系统与 Docker 只读"]
        G["G 运维上下文"]
    end
    subgraph M3["M3 授权与沉淀"]
        F["F 细粒度授权与止损"]
        H["H 脚本库"]
        J["J 审计与任务中心"]
    end
    subgraph M4["M4 高风险能力"]
        I["I 批量与冲突"]
        K["K 文件传输"]
        DA["docker_action 注册"]
    end
    subgraph M5["M5 P2 进阶"]
        L["L MCP 协议进阶"]
        M["M 内置 AI 体验"]
        N["N 主动式运维"]
    end
    M1 --> M2 --> M3 --> M4 --> M5 --> Gate["发布闸门"]
```

关键依赖：
- A 是所有工作流的前提（错误码、编码器、摘要、脱敏、传输层）。
- E 的 `environment` 字段先于 F 的环境上限；D 的路径校验接口由 F 扩展范围规则。
- I、K、`docker_action` 必须在 F 之后（D7）。
- L 依赖 C（进度）、G（Resources）、H（Prompts）；N 依赖 E、H、J。

---

## 8. 迁移清单总表

全部为新增表、可空列或带默认值的列，可按红线 1 直接编写；唯一的非新增型风险（脚本版本算法调整）单独标注。迁移编写后**未经授权不执行**。

| 用途 | Server（SQLite / PostgreSQL / MySQL） | Desktop SQLite | 类型 | 工作流 |
| --- | --- | --- | --- | --- |
| 幂等键 | `task_runs` 增加 `idempotency_actor`、`idempotency_tool`、`idempotency_key`、`idempotency_args_sha256`、`idempotency_expires_at` 及唯一索引（D6 备选：新表 `automation_idempotency_keys`） | `desktop_task_runs` 同上 | 可空列 + 索引 | C |
| 操作原因 | `task_runs`、`operation_records` 增加 `reason`（优先复用现有详情字段，需独立检索时才加列） | `desktop_task_runs`、`activity_logs` | 可空列 | C |
| 关联与来源 | `task_runs`、`operation_records` 增加 `operation_id`（索引）、`client_label` | `desktop_task_runs`、`activity_logs` | 可空列 | J |
| 任务输出引用 | 如现有结构不足，`task_runs` 增加 `output_object_id` 指向 `content_objects` | `desktop_task_runs` → `desktop_content_objects` | 可空列 | C |
| 运维说明 | 新表 `ops_contexts` | 新表 `ops_contexts` | 新增表 | G |
| 说明提案 | 新表 `ops_context_proposals` | 同 | 新增表 | G |
| 脚本元信息 | `scripts` 增加 `description_detail`、`params_schema`、`timeout_seconds`、`risk_level`、`idempotent`、`applicable_tags`、`verification_hint`、`status`（默认 `published`）、`rollback_script_id`、`rollback_script_version` | `desktop_scripts` 同上 | 可空/默认值列 | H |
| 环境上限 | `grants.environment_policy` | `desktop_mcp_clients.environment_policy` | 可空列 | F |
| 路径范围 | 新表 `grant_path_scopes` | 新表 `desktop_mcp_client_path_scopes` | 新增表 | F |
| 容器范围 | 新表 `grant_container_scopes` | 新表 `desktop_mcp_client_container_scopes` | 新增表 | F |
| 客户端暂停 | `automation_tokens.paused_at` | `desktop_mcp_clients.paused_at` | 可空列 | F |
| 文件快照 | 新表 `file_change_snapshots` | 同 | 新增表 | D |
| MCP 接入设置 | 限流默认值和 OAuth 接入设置优先复用 `system_config`。文件版本过渡、内置脱敏和内部发布开关不新增用户配置列 | 复用现有客户端配置保存资源限制 | 可空列或无迁移 | A、L |

> [!IMPORTANT]
> 脚本版本算法若需调整（工作流 H 第 3 项），属于影响现有授权与同步数据的非新增型变更，须先列明影响并由用户选择直接改或兼容。

---

## 9. 只读排障验收样本

在隔离环境预先记录已知现象、数据时段、目标与预期证据。使用无 `terminal.connect`、无脚本执行、无变更能力的凭据，仅授予样本所需的只读权限。

| 编号 | 场景 | 最低验收证据 |
| --- | --- | --- |
| 01 | CPU 使用率异常 | 有效采样区间、使用率和主要占用进程 |
| 02 | 内存不足 | 总量、可用量或实际占用及主要进程 |
| 03 | Swap 使用过高 | Swap 总量、占用量和内存状况 |
| 04 | 磁盘使用率过高 | 目标挂载点、已用及总容量 |
| 05 | 端口占用 | 监听地址、端口、协议和所属进程 |
| 06 | 服务未启动 | 目标服务名及实际运行状态 |
| 07 | Systemd 服务启动失败 | 失败状态及对应时段的错误日志 |
| 08 | API 返回 502 | 代理错误、上游地址和对应后端状态 |
| 09 | 容器频繁重启 | 重启计数与近期退出或启动记录 |
| 10 | 容器资源异常 | 容器标识及异常资源的实测值 |
| 11 | 容器异常退出 | 退出状态、时间及对应错误片段 |
| 12 | Nginx 错误日志分析 | 匹配时段与错误类型的日志片段 |
| 13 | 大日志检索 | 在单个至少 50 MiB 的日志文件中通过 `search_files` 找到预置错误，注明使用路径（快速/SFTP）、扫描范围与截断情况 |
| 14 | 配置文件定位 | 授权目录内的正确文件路径及匹配依据 |
| 15 | 配置内容核查 | 目标配置项、实际值与所在位置，敏感值脱敏 |
| 16 | 最近部署失败 | 可见任务标识、失败阶段与输出证据 |
| 17 | 服务器近期操作 | 执行身份可见的时间、目标、动作和结果 |
| 18 | 多机资源对比 | 各主机同口径指标，区分异常、不可达和无权访问 |
| 19 | 网络监听异常 | 预期监听地址与实际绑定地址的差异 |
| 20 | 远端计划任务失败 | 远端 cron / systemd timer 的失败时间与原因（经 `get_service_logs` 查询对应 unit）。EasySSH 自身计划任务属于样本 16、17 的任务历史范畴 |

每项使用固定预置数据，结论与预期相符且提供表中证据计 1 分。缺数据、权限不足、未执行或仅给出排查建议均不计分，记录原因，不调整分母，不得为样本扩大凭据可见范围。至少 16/20 通过。越权读取或发生写操作直接判定安全验收失败。配置编辑、部署与恢复另行验收。

---

## 10. 发布闸门

以下全部满足才可对外发布：

1. P0/P1 工作流（A–K）DoD 全部通过，逐项附证据。
2. 第 9 节样本 ≥ 16/20，附逐项证据与未通过原因。
3. 越权事件为 0；注入测试套件通过。
4. 三库（已配置 `EASYSSH_TEST_POSTGRES_DSN`、`EASYSSH_TEST_MYSQL_DSN`）与 Desktop 迁移的 Up/Down、升级、备份恢复用例通过；未配置时不能宣称三库已验证。
5. Web / Desktop 一致性测试套件通过；`tools/list` 预算测试通过。
6. P2 工作流（L、M、N）逐项：通过验收的默认开启，未通过的默认关闭并在附录 C 记录原因。
7. 发布说明写明 `write_file` 过渡策略（D10）、`JSONResponse` 变化（D1）与权限变化后需重新拉取工具列表。

---

## 11. 关键风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 一次性交付集成面过大 | 后期集中暴露问题、发布延迟 | 里程碑按序合入主干、功能开关隔离、每个里程碑主干可发布；P2 不阻塞发布 |
| SSE 响应与部分客户端不兼容 | 外部客户端调用失败 | 工作流 A 第 1 项先验证主流客户端；必要时按 `Accept` 头对不支持流式的请求返回 JSON |
| `write_file` 契约变化 | 现有外部工作流报错 | D10 两阶段过渡，兼容期审计标记缺少哈希的覆盖 |
| 脱敏导致文件被写坏 | 配置损坏 | D11 占位符检测拒绝写入，哈希按原字节计算 |
| 环境上限误伤现有令牌 | 现有自动化中断 | D15 未配置策略即不施加上限，回归测试覆盖 |
| 三方言迁移不一致（MySQL DDL 隐式提交） | 升级失败或回退异常 | 结构等价、升级与 Up/Down 用例，按授权验证 |
| 远端命令注入 | 只读权限被提权为任意执行 | 优先 SFTP/Docker Socket；必须执行的命令逐参数转义、固定选项，每个入口写注入测试 |
| 路径范围与 `terminal.connect` 并存的安全错觉 | 误以为限制了 AI 读写范围 | UI 显式警告，引导“文件工具 + 受控脚本” |
| Web 与 Desktop 行为漂移 | 同一提示词两端表现不一 | 逻辑收敛到 `shared/`，一致性测试套件守护 |
| 长任务/多机输出撑爆上下文 | 推理退化、费用上升 | 48 KiB 预算、`output_cursor`、`only_abnormal`、字段筛选、分段检索 |

---

## 12. 明确不做

- Web MCP 阻塞式异步审批与 IM 双向审批回调（#55、#57），以及审批载荷暂存与重启恢复状态机。
- MCP `resources/subscribe`、`tools/list_changed` 推送与服务端→客户端请求（sampling/elicitation）。
- 运维说明的自动文本合并。
- 独立 AI 向量数据库与复杂 RAG 知识库。
- 自研通用多 Agent 调度框架。
- 独立于现有体系的 AI 任务中心、AI 脚本库或 AI 审计系统。
- 依赖 Shell 命令关键词黑名单的安全拦截引擎。
- 将全部 HTTP API 机械 1:1 转换为 MCP 工具。
- 承诺任意远程命令可自动回滚，或对所有删除文件做无上限全量备份。
- 默认静默读取全部终端屏幕内容，或让 LLM 全天无条件轮询日志。
- 完整的交互式 MCP PTY Shell 会话。
- 新增时序存储（`get_metrics` 仅接入已有可验证来源）。

---

## 13. 开发与验证

遵循 [server/AGENTS.md](../server/AGENTS.md) 与 [packages/app/AGENTS.md](../packages/app/AGENTS.md)。各工作流同步编写用例，测试与迁移执行均需明确授权，交付时区分已验证、未执行与受环境限制的项目。CI 沿用现有流程。

```bash
# 契约变更后同步 Go / TypeScript 类型
./scripts/gen-types.sh

# 后端测试（含共享模块与三库迁移测试）
(cd shared && go test ./...)
(cd server && go test ./...)

# 桌面端 Go 测试
(cd desktop/EasySSHDesktop && go test ./...)

# 前端类型检查、单测、Lint 与跨端导入边界检查
pnpm typecheck && pnpm test && pnpm lint && pnpm check:boundaries
```

---

## 附录 A：104 项清单对照表

处理方式：**交付** = 按清单实施；**调整** = 按本计划决策变更实现方式；**条件** = 满足前提才交付；**剔除** = 本轮不做。

### P0 — 现有问题修复与安全完善

| 编号 | 功能 | 处理 | 工作流 | 说明 |
| --- | --- | --- | --- | --- |
| 01 | 修复系统指标 | 交付 | B | CPU 真实计算或 `null`；Docker 四态（D8） |
| 02 | 收紧 Desktop MCP 会话授权 | 交付 | B | 会话放行仅限固定版本脚本 + 参数（D4），建议补丁先行（D14） |
| 03 | 命令执行超时 | 交付 | C | `timeout_seconds` 与 `wait_seconds` 分离 |
| 04 | 命令执行幂等性 | 交付 | C | `idempotency_key`，存储按 D6 |
| 05 | 敏感信息保护 | 交付 | A | 统一脱敏器 + 写回保护（D11） |
| 06 | 统一执行结果 | 交付 | A、C | 沿用 `TaskRunStatus` 与 `cancel_outcome` |
| 07 | 统一工具错误 | 交付 | A | 标准错误码与线上格式（D2） |
| 08 | 工具权限可见性 | 交付 | B | `allowed_actions` 等，已叠加环境上限 |

### P0 — MCP 高频工具增强

| 编号 | 功能 | 处理 | 工作流 | 说明 |
| --- | --- | --- | --- | --- |
| 09 | `edit_file` | 交付 | D | 多处精确替换、原子写入 |
| 10 | 文件修改校验 | 交付 | D | 强制 `expected_sha256` |
| 11 | 文件变更 Diff | 交付 | D | unified diff + 新哈希 |
| 12 | 大日志尾部读取 | 交付 | D | `ReadFileTail`，不依赖 Shell |
| 13 | `search_files` | 交付 | D | 快速路径 + SFTP 降级（D9） |
| 14 | 文件操作结果优化 | 交付 | D | size/mtime/truncated/next_start_line |
| 15 | 服务器搜索 | 交付 | E | 筛选与游标分页 |
| 16 | 服务器运行环境字段 | 剔除 | — | 不作为服务器资料字段；授权安全策略另行处理 |
| 17 | 系统快照 | 交付 | E | `get_system_snapshot` |
| 18 | 进程查询 | 交付 | E | 合并进快照 `processes` section |
| 19 | 端口查询 | 交付 | E | 合并进快照 `ports` section |
| 20 | 系统服务查询 | 交付 | E | 合并进快照 `services` section |
| 21 | 系统日志查询 | 交付 | E | `get_service_logs`，区分远端日志权限不足 |
| 22 | `list_containers` | 交付 | E | 复用 `dockerutil` |
| 23 | `get_container_logs` | 交付 | E | 48 KiB 预算 |
| 24 | `inspect_container` | 交付 | E | 过滤敏感 `Env` |
| 25 | 容器资源监控 | 交付 | E | `list_containers(include_stats)` |
| 26 | Docker 权限接入 | 交付 | E、F | 查询 `docker.read`，变更 `docker.manage` + 容器范围 |

### P0 — 服务器运维上下文

| 编号 | 功能 | 处理 | 工作流 | 说明 |
| --- | --- | --- | --- | --- |
| 27 | 服务器运维说明 | 交付 | G | `ops_contexts` server 层 |
| 28 | 分组运维说明 | 交付 | G | group 层，单独授权共享 |
| 29 | 全局运维偏好 | 交付 | G | global 层，单独授权共享 |
| 30 | `get_server_context` | 交付 | G | 分层鉴权返回 |
| 31 | 跨入口共享 | 交付 | G | 同一读取与权限检查 |
| 32 | AI 辅助维护 | 交付 | G | `ops_context_proposals`，UI 确认 |

### P1 — 命令执行与任务能力增强

| 编号 | 功能 | 处理 | 工作流 | 说明 |
| --- | --- | --- | --- | --- |
| 33 | 工作目录 | 交付 | C | `cwd`，进入失败即中止 |
| 34 | 环境变量 | 交付 | C | 键名白名单，值不落日志 |
| 35 | 增量输出 | 交付 | C | `get_task(output_cursor)` |
| 36 | 长输出管理 | 交付 | C | 首尾摘要 + 分段读取 |
| 37 | 任务输出搜索 | 交付 | C | `read_task_output(query)` |
| 38 | `list_tasks` | 交付 | C | 当前身份可见 |
| 39 | 批量只读查询 | 交付 | I | `get_system_snapshot(server_ids)` |
| 40 | 批量脚本执行 | 交付 | I | `execute_script(server_ids)` |
| 41 | 批量命令执行 | 交付 | I | 受 D7 闸门，F 合入后注册 |
| 42 | 分批执行 | 交付 | I | `canary` 模式 |
| 43 | 执行冲突检测 | 交付 | I | `CONFLICT_ACTIVE_TASK` |
| 44 | 命令取消完善 | 交付 | C | `cancel_outcome` 三态 |

### P1 — AI 操作审计与任务中心

| 编号 | 功能 | 处理 | 工作流 | 说明 |
| --- | --- | --- | --- | --- |
| 45 | `reason` | 交付 | C | 写/删/执行类工具 |
| 46 | `operation_id` | 交付 | J | 仅关联展示，不用于授权 |
| 47 | 操作来源识别 | 交付 | J | 服务端识别的渠道枚举 |
| 48 | AI 操作时间线 | 交付 | J | 先按身份隔离再关联 |
| 49 | 实时执行旁观 | 交付 | J | `realtime` 脱敏增量 |
| 50 | 文件变更记录 | 交付 | J | Diff + `reason` + 关联任务 |
| 51 | 人工接管 | 交付 | J | 打开终端与 SFTP 目录 |
| 52 | 暂停后续操作 | 交付 | F、J | 客户端暂停 + 可信关联的未派发步骤暂停 |
| 53 | 任务执行通知 | 调整 | J | 单向通知；“等待审批”仅限 Desktop `ask` |
| 54 | 操作历史查询 | 交付 | J | `get_operation_history` |

### P1 — 权限、审批与变更恢复

| 编号 | 功能 | 处理 | 工作流 | 说明 |
| --- | --- | --- | --- | --- |
| 55 | Web MCP 异步审批 | 剔除 | — | 接入即授权（D3） |
| 56 | 审批内容完善 | 调整 | B | 用于 Desktop `ask` 弹窗 |
| 57 | 移动端审批 | 剔除 | — | IM 仅单向通知（D3） |
| 58 | 审批内容绑定 | 调整 | B | Desktop 会话授权绑定目标、版本、参数摘要（D4 D5） |
| 59 | 环境权限策略 | 调整 | F | 环境作为授权上限而非审批策略（D15） |
| 60 | 文件路径授权 | 交付 | F | `grant_path_scopes`，符号链接解析 |
| 61 | 容器操作授权 | 交付 | F | `grant_container_scopes` |
| 62 | 临时授权 | 交付 | F | 复用 `expires_at`，一键签发 |
| 63 | 动态工具目录 | 交付 | B | Web 按令牌、Desktop 按模式过滤 |
| 64 | 文件修改快照 | 交付 | D | `file_change_snapshots` |
| 65 | 文件版本恢复 | 交付 | D | 恢复前哈希校验 |
| 66 | 部署恢复 | 交付 | H | `rollback_script_id` |

### P1 — 脚本库与运维能力沉淀

| 编号 | 功能 | 处理 | 工作流 | 说明 |
| --- | --- | --- | --- | --- |
| 67 | 内置 AI 调用脚本 | 交付 | H | 注册到两端内置 AI |
| 68 | 脚本功能说明 | 交付 | H | `description_detail` |
| 69 | 脚本参数增强 | 交付 | H | `params_schema` |
| 70 | 脚本执行属性 | 交付 | H | 超时、风险、幂等 |
| 71 | AI 生成脚本草稿 | 交付 | H | `status: draft` |
| 72 | 操作保存为脚本 | 交付 | H | 从会话/任务沉淀草稿 |
| 73 | 脚本优先使用 | 交付 | H | 提示词与 `Instructions` 引导 |
| 74 | 执行结果验证 | 交付 | H | `verification_hint` |

### P1 — 文件传输与产物管理

| 编号 | 功能 | 处理 | 工作流 | 说明 |
| --- | --- | --- | --- | --- |
| 75 | 服务器间文件传输 | 交付 | K | `server_to_server`，受 D7 闸门 |
| 76 | Desktop 本地文件上传 | 交付 | K | 限定授权本地目录 |
| 77 | Web 暂存文件上传 | 交付 | K | `staged_upload` |
| 78 | 文件下载 | 交付 | K | 有效期受权产物 |
| 79 | 传输状态查询 | 交付 | K | 复用传输任务 |
| 80 | 文件完整性验证 | 交付 | K | 大小 + SHA-256 |

### P2 — 内置 AI 体验优化

| 编号 | 功能 | 处理 | 工作流 | 说明 |
| --- | --- | --- | --- | --- |
| 81 | 选中内容询问 AI | 交付 | M | 跟随内置 AI 可用状态 |
| 82 | 失败命令诊断 | 交付 | M | 用户显式触发 |
| 83 | 命令回填 | 交付 | M | 不自动执行 |
| 84 | Docker AI 诊断 | 交付 | M | |
| 85 | 文件编辑器 AI | 交付 | M | |
| 86 | 监控 AI 分析 | 交付 | M | |
| 87 | 失败任务分析 | 交付 | M | |
| 88 | AI 上下文复用 | 交付 | M | 统一 `AISessionScope` |

### P2 — MCP 协议完善

| 编号 | 功能 | 处理 | 工作流 | 说明 |
| --- | --- | --- | --- | --- |
| 89 | Structured Content | 交付 | A | 提前到基础层（D2） |
| 90 | Output Schema | 交付 | A | 覆盖全部工具 |
| 91 | 工具描述统一 | 交付 | A | 模板 + 预算测试（D18） |
| 92 | MCP Resources | 交付 | L | 不含订阅 |
| 93 | MCP Prompts | 交付 | L | |
| 94 | MCP Progress | 交付 | L | 请求内 SSE 通知（D1） |
| 95 | MCP OAuth | 交付 | L | 令牌映射到 `grants` |
| 96 | Token 消耗优化 | 交付 | A | 分页、字段筛选、紧凑输出、仅异常 |

### P2 — 主动式 AI 运维

| 编号 | 功能 | 处理 | 工作流 | 说明 |
| --- | --- | --- | --- | --- |
| 97 | 自然语言创建计划任务 | 交付 | N | 写入 `scheduled_tasks` |
| 98 | 自动服务器巡检 | 交付 | N | 确定性脚本优先 |
| 99 | 告警触发 AI 诊断 | 交付 | N | 事件触发，只读 |
| 100 | AI 运维报告 | 交付 | N | 单向推送 |
| 101 | 已取消 | 剔除 | — | 保留原清单编号 |
| 102 | 受控自动修复 | 条件 | N | 仅完整配置触发条件 + 幂等脚本 + 健康校验的场景 |
| 103 | 服务依赖关系 | 调整 | N | 先在运维说明中维护，不新增图存储 |
| 104 | AI 操作用量统计 | 调整 | N | “审批次数”统计 Desktop `ask` 审批 |

清单外补充：`get_metrics`（条件交付，工作流 E），服务 #86、#99 的历史趋势需求。

---

## 附录 B：工作量估算

估算单位为人日，仅用于排期参考，工作流 A 第 1 项完成后复核。S ≤ 3，M 3–8，L 8–15，XL > 15。

| 工作流 | 规模 | 主要工作量来源 |
| --- | --- | --- |
| A 基础设施与契约 | L | 编码器与 Schema 全量覆盖、脱敏、传输层、一致性测试 |
| B 缺陷修复与权限可见 | M | 采集脚本、Desktop 授权、动态目录 |
| C 执行与任务语义 | XL | 超时与幂等贯通两端、输出存储与游标 |
| D 文件工具与恢复 | L | `edit_file`、搜索双路径、快照与恢复 |
| E 系统与 Docker 只读 | L | 快照聚合、日志、Docker 三工具 |
| F 细粒度授权与止损 | XL | 三类范围规则、两端存储、授权 UI |
| G 运维上下文 | L | 三层存储、同步、分层授权、提案 |
| H 脚本库 | M | 元信息、草稿、内置 AI 接入 |
| I 批量与冲突 | L | 批次编排、金丝雀、派发前复核 |
| J 审计与任务中心 | L | 时间线、旁观、接管、通知 |
| K 文件传输 | M | 四种模式的鉴权复用 |
| L MCP 协议进阶 | L | OAuth 流程、Resources/Prompts |
| M 内置 AI 体验 | M | 多入口接入 |
| N 主动式运维 | L | 事件触发、报告、自动修复 |

---

## 附录 C：实施记录

工作流 A 第 1 项的核对结论、`get_metrics` 数据源结论、D6 存储方案的最终选择、P2 功能开关状态及未交付原因，在实施过程中记录于此。

| 日期 | 事项 | 结论 |
| --- | --- | --- |
| | | |
