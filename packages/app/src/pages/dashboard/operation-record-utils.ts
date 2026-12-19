import type { OperationRecord, OperationRecordSummary } from "@/lib/api/operation-records"

export function operationRecordDetailPreview(record: OperationRecord | null | undefined) {
  if (!record) return ""
  if (record.detail_json) {
    try {
      return JSON.stringify(JSON.parse(record.detail_json), null, 2)
    } catch {
      return record.detail_json
    }
  }
  return record.error_message || record.resource || record.user_agent || "-"
}

// Group only a complete, verifiable set from one attempt. Incomplete pages,
// filtered targets and retries remain individually accessible. Pagination
// and export always refer to source records, never the displayed groups.
export function groupTargetResults(records: OperationRecordSummary[]) {
  const parents = new Map(records.filter(record => record.source_table === "task_runs")
    .map(record => [record.source_id, record]))
  const members = new Map<string, OperationRecordSummary[]>()
  for (const child of records) {
    if (child.source_table !== "task_target_runs" || !child.server_id) continue
    const [runId, serverId] = child.source_id.split(":")
    const parent = parents.get(runId)
    if (!parent || child.server_id !== serverId || child.attempt !== parent.attempt ||
        child.action !== parent.action || child.source_id !== runId + ":" + serverId) continue
    const group = members.get(parent.id) ?? []
    group.push(child)
    members.set(parent.id, group)
  }
  const targets = new Map<string, OperationRecordSummary[]>()
  const grouped = new Set<string>()
  for (const parent of parents.values()) {
    const children = members.get(parent.id)
    if (!children?.length || parent.total_count !== children.length ||
        new Set(children.map(child => child.server_id)).size !== children.length) continue
    // A successful summary must never conceal an exceptional target.
    if (parent.status === "success" && children.some(child => child.status !== "success")) continue
    targets.set(parent.id, children)
    children.forEach(child => grouped.add(child.id))
  }
  return { rows: records.filter(row => !grouped.has(row.id)), targets }
}
