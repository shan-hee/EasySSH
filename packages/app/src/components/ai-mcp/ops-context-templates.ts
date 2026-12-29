import type { OpsContextScopeType } from "@/lib/api/ops-context"
import type { Server } from "@/lib/server-types"

export interface OpsContextTemplate {
  id: string
  labelKey: string
  content: string
}

const isZhLocale = (locale: string) => locale.toLowerCase().startsWith("zh")

export function getOpsContextTemplates(scope: OpsContextScopeType, locale: string): OpsContextTemplate[] {
  const zh = isZhLocale(locale)
  if (scope === "global") {
    return [
      {
        id: "global-rules",
        labelKey: "templates.globalRules",
        content: zh
          ? [
              "## 全局运维规则",
              "- 修改配置或执行变更前，先读取当前文件并确认备份或回滚方案。",
              "- 排障优先使用只读查询，先给出根因与证据，再建议修复步骤。",
              "- 重启关键服务或容器前，先确认受影响的业务与监听端口。",
              "- 严禁在运维档案、脚本参数或日志中记录密码、私钥和令牌。",
              "",
              "## 团队习惯",
              "- 常用部署目录：`/opt/` 或 `/srv/`",
              "- 变更输出风格：优先给结论、影响范围与验证命令",
            ].join("\n")
          : [
              "## Global Ops Rules",
              "- Read current files and confirm a rollback plan before editing configs or making changes.",
              "- Prefer read-only diagnostics first; present root cause and evidence before suggesting fixes.",
              "- Check affected services and listening ports before restarting workloads or containers.",
              "- Never store passwords, private keys, or tokens in ops profiles, scripts, or logs.",
              "",
              "## Conventions",
              "- Common deployment roots: `/opt/` or `/srv/`",
              "- Reporting style: lead with findings, impact, and verification steps",
            ].join("\n"),
      },
    ]
  }

  if (scope === "group") {
    return [
      {
        id: "group-cluster",
        labelKey: "templates.groupCluster",
        content: zh
          ? [
              "## 分组职责与架构",
              "- 业务角色：",
              "- 上下游依赖：",
              "",
              "## 发布与变更约定",
              "- 推荐发布顺序（如先灰度节点，再其余节点）：",
              "- 共享配置/域名/入口：",
              "",
              "## 操作红线",
              "- 禁止同时重启全部节点。",
            ].join("\n")
          : [
              "## Group Role & Topology",
              "- Business role:",
              "- Upstream / downstream dependencies:",
              "",
              "## Rollout & Change Rules",
              "- Recommended rollout order (e.g., canary first, then remaining nodes):",
              "- Shared entrypoints / domains / configs:",
              "",
              "## Guardrails",
              "- Do not restart all nodes at the same time.",
            ].join("\n"),
      },
    ]
  }

  return [
    {
      id: "server-general",
      labelKey: "templates.serverGeneral",
      content: zh
        ? [
            "## 业务角色",
            "- 用途：",
            "",
            "## 操作红线",
            "- 变更前需确认：",
            "",
            "## 核心服务与重启方式",
            "- 服务 / Compose 项目：",
            "- 重启与重载方式：",
            "",
            "## 关键路径与日志",
            "- 部署目录：",
            "- 配置文件：",
            "- 日志位置：",
            "",
            "## 排障备忘",
            "- 健康检查：",
          ].join("\n")
        : [
            "## Role",
            "- Purpose:",
            "",
            "## Guardrails",
            "- Verify before changes:",
            "",
            "## Services & Restart",
            "- Services / Compose projects:",
            "- Safe restart / reload commands:",
            "",
            "## Key Paths & Logs",
            "- App directory:",
            "- Config files:",
            "- Log paths:",
            "",
            "## Troubleshooting Notes",
            "- Health checks:",
          ].join("\n"),
    },
    {
      id: "server-web",
      labelKey: "templates.serverWeb",
      content: zh
        ? [
            "## 业务角色",
            "- Web 网关 / 应用节点",
            "",
            "## 反代与证书",
            "- 代理服务（Nginx / Caddy）：",
            "- 站点配置目录：`/etc/nginx/conf.d/`",
            "- 证书续期方式：",
            "",
            "## 应用部署",
            "- 应用目录：",
            "- 启动与重载（修改配置先做 `nginx -t`）：",
            "- 日志路径：`/var/log/nginx/`",
          ].join("\n")
        : [
            "## Role",
            "- Web gateway / application node",
            "",
            "## Proxy & TLS",
            "- Reverse proxy (Nginx / Caddy):",
            "- Site configs: `/etc/nginx/conf.d/`",
            "- Certificate renewal:",
            "",
            "## Application",
            "- App directory:",
            "- Safe reload (run `nginx -t` before reloading):",
            "- Log path: `/var/log/nginx/`",
          ].join("\n"),
    },
    {
      id: "server-db",
      labelKey: "templates.serverDb",
      content: zh
        ? [
            "## 业务角色",
            "- 数据库 / 缓存节点",
            "",
            "## 操作红线",
            "- 严禁直接重启或强制停止数据库进程，变更前确认主从与业务窗口。",
            "- 严禁写入明文账号密码。",
            "",
            "## 实例与目录",
            "- 数据目录：",
            "- 配置文件：",
            "- 慢查询与错误日志：",
            "",
            "## 备份与恢复",
            "- 备份位置与周期：",
          ].join("\n")
        : [
            "## Role",
            "- Database / cache node",
            "",
            "## Guardrails",
            "- Never restart or force-stop database processes directly without checking replication and maintenance window.",
            "- Never record plaintext credentials.",
            "",
            "## Instance & Paths",
            "- Data directory:",
            "- Config file:",
            "- Slow query / error logs:",
            "",
            "## Backup & Recovery",
            "- Backup location & schedule:",
          ].join("\n"),
    },
  ]
}

export function buildServerAuditPrompt(server: Server, currentVersion: number | undefined, locale: string): string {
  const label = server.name ? `${server.name} (${server.host})` : server.host
  const versionHintZh = currentVersion
    ? `当前已有服务器档案版本 v${currentVersion}，请先调用 get_server_context 读取现有内容，在其基础上合并整理并保留已有人工约定，提交提案时传入 base_version=${currentVersion}。`
    : "当前该服务器还没有运维档案，请先调用 get_server_context 确认后整理初版草案。"
  const versionHintEn = currentVersion
    ? `This server already has ops profile v${currentVersion}. Call get_server_context first, preserve valid manual notes, and pass base_version=${currentVersion} when proposing.`
    : "This server does not have an ops profile yet. Check get_server_context first, then draft an initial profile."

  if (isZhLocale(locale)) {
    return [
      `请帮我只读梳理服务器「${label}」(server_id=${server.id}) 的运维档案，不要对服务器做任何修改。`,
      versionHintZh,
      "建议按以下步骤完成：",
      "1. 使用只读工具查看系统概况、关键目录、配置文件或服务状态（如 Docker/Compose、Web 反代、应用目录与日志路径）。",
      "2. 总结成清晰简明的 Markdown 档案，覆盖：业务角色、核心服务与部署方式、关键配置与日志路径、注意事项/操作红线。",
      "3. 严禁写入任何密码、私钥、Token 或连接串明文。",
      "4. 调用 propose_server_context 提交待核实提案，并在回复中简要列出你确认到的关键发现。",
    ].join("\n")
  }

  return [
    `Please run a read-only audit of server "${label}" (server_id=${server.id}) and draft its ops profile without making any changes on the server.`,
    versionHintEn,
    "Recommended steps:",
    "1. Use read-only tools to inspect system info, key directories, config files, and workloads (e.g., Docker/Compose, web proxies, app directories, and log paths).",
    "2. Summarize into a concise Markdown profile covering: role, core services & deployment, key config/log paths, and operational guardrails.",
    "3. Never include passwords, private keys, tokens, or plaintext secrets.",
    "4. Submit the draft via propose_server_context for review and summarize your verified findings in the reply.",
  ].join("\n")
}
