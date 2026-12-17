import assert from "node:assert/strict"
import test from "node:test"

import type { OperationRecordSummary } from "../src/lib/api/operation-records"
import type { AuditLogSummary } from "../src/lib/log-types"
import {
  deduplicateAuditLogs,
  deduplicateOperationRecords,
  formatPrettyLogPayload,
  formatReadableResourceSubtitle,
  formatSourceLabel,
  resolveHumanActionLabel,
  resolveRecordDisplayTitle,
  resolveServerIdsInText,
} from "../src/lib/log-presentation"

const SERVER_UUID_1 = "11111111-2222-3333-4444-555555555555"
const SERVER_UUID_2 = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
const SERVER_MAP = new Map([
  [SERVER_UUID_1, "prod-hk-01"],
  [SERVER_UUID_2, "edge-jp-02"],
])

function opRecord(overrides: Partial<OperationRecordSummary> = {}): OperationRecordSummary {
  return {
    id: "op-1",
    username: "",
    type: "execution",
    category: "activity",
    action: "write_file",
    status: "success",
    server_name: "",
    title: "write_file",
    resource: "/etc/nginx/nginx.conf",
    source: "mcp",
    ip: "127.0.0.1",
    duration_ms: 120,
    progress: 100,
    total_count: 1,
    success_count: 1,
    failure_count: 0,
    bytes_total: 0,
    bytes_processed: 0,
    speed_bps: 0,
    source_table: "task_runs",
    source_id: "run-1",
    created_at: "2026-12-16T08:00:00Z",
    updated_at: "2026-12-16T08:00:00Z",
    ...overrides,
  }
}

function auditRow(overrides: Partial<AuditLogSummary> = {}): AuditLogSummary {
  return {
    id: "log-1",
    username: "",
    type: "execution",
    action: "write_file",
    category: "activity",
    resource: "/etc/nginx/nginx.conf",
    source: "mcp",
    status: "success",
    ip: "127.0.0.1",
    created_at: "2026-12-16T08:00:00Z",
    source_table: "task_runs",
    source_id: "run-1",
    total_count: 1,
    ...overrides,
  }
}

test("resolves raw tool actions, ai_ prefixes, and English SSH session titles", () => {
  assert.equal(resolveHumanActionLabel("write_file", "write_file", "zh-CN"), "写入文件")
  assert.equal(resolveHumanActionLabel("ai_execute_command", "ai_execute_command", "zh-CN"), "AI · 执行命令")
  assert.equal(
    resolveRecordDisplayTitle({ action: "ssh_session", title: "SSH session" }, "SSH 会话", "其他操作", "zh-CN"),
    "SSH 会话",
  )
  assert.equal(formatSourceLabel("manual", "zh-CN"), "手动操作")
  assert.equal(formatSourceLabel("mcp", "zh-CN"), "MCP 接入")
})

test("replaces raw server UUIDs in notifications and resource fields with server names", () => {
  assert.equal(resolveServerIdsInText(SERVER_UUID_1, SERVER_MAP, "zh-CN"), "prod-hk-01")
  assert.equal(
    resolveServerIdsInText(`${SERVER_UUID_1}, ${SERVER_UUID_2}`, SERVER_MAP, "zh-CN"),
    "prod-hk-01、edge-jp-02",
  )
  assert.equal(
    resolveServerIdsInText(`任务在 ${SERVER_UUID_1} 上执行成功`, SERVER_MAP, "zh-CN"),
    "任务在 prod-hk-01 上执行成功",
  )
  assert.equal(
    formatReadableResourceSubtitle("0123456789abcdef0123456789abcdef", "SSH 会话", "prod-hk-01", SERVER_MAP, "zh-CN"),
    null,
  )
})

test("deduplicates paired single-host task_runs and task_target_runs records while preserving server name", () => {
  const parent = opRecord({ id: "p1", source_table: "task_runs", source_id: "run-42", server_name: "", total_count: 1 })
  const child = opRecord({
    id: "c1",
    source_table: "task_target_runs",
    source_id: "run-42:target-1",
    server_name: "prod-hk-01",
    total_count: 0,
  })
  const merged = deduplicateOperationRecords([parent, child], SERVER_MAP, "zh-CN")
  assert.equal(merged.length, 1)
  assert.equal(merged[0].id, "p1")
  assert.equal(merged[0].server_name, "prod-hk-01")
  assert.equal(merged[0].total_count, 1)

  const mergedAudit = deduplicateAuditLogs([
    auditRow({ id: "a1", source_table: "task_runs", source_id: "run-42", total_count: 1 }),
    auditRow({ id: "a2", source_table: "task_target_runs", source_id: "run-42:target-1", total_count: 0 }),
  ])
  assert.equal(mergedAudit.length, 1)
  assert.equal(mergedAudit[0].id, "a1")

  // Fallback deduplication when backend summary omits source_table/source_id and timestamps differ by sub-seconds
  const fallbackMerged = deduplicateAuditLogs(
    [
      auditRow({
        id: "f1",
        type: "execution",
        action: "command",
        source_table: undefined,
        source_id: undefined,
        server_name: "",
        resource: SERVER_UUID_1,
        created_at: "2026-12-16T08:00:00.120Z",
      }),
      auditRow({
        id: "f2",
        type: "execution",
        action: "command",
        source_table: undefined,
        source_id: undefined,
        server_name: "prod-hk-01",
        resource: "prod-hk-01",
        created_at: "2026-12-16T08:00:00.490Z",
      }),
    ],
    SERVER_MAP,
    "zh-CN",
  )
  assert.equal(fallbackMerged.length, 1)
  assert.equal(fallbackMerged[0].server_name, "prod-hk-01")
})

test("pretty-prints JSON payloads and normalizes empty dash values", () => {
  assert.equal(formatPrettyLogPayload('{"a":1}'), '{\n  "a": 1\n}')
  assert.equal(formatPrettyLogPayload("-"), "")
  assert.equal(formatPrettyLogPayload("plain text"), "plain text")
})
