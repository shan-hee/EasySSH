export interface DiffLine {
  kind: "context" | "add" | "remove" | "header"
  text: string
  oldLine?: number
  newLine?: number
}

/**
 * Lightweight deterministic line diff for previewing edits, snapshots, and proposals.
 */
export function buildUnifiedDiff(before: string, after: string, label = "file"): string {
  const a = before.replace(/\r\n/g, "\n").split("\n")
  const b = after.replace(/\r\n/g, "\n").split("\n")

  // Fast trim of common prefix & suffix to keep O(N*M) tiny on typical configs.
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++
  }
  let suffix = 0
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++
  }

  if (prefix === a.length && prefix === b.length) {
    return ""
  }

  const aMid = a.slice(prefix, a.length - suffix)
  const bMid = b.slice(prefix, b.length - suffix)
  const ctxBefore = a.slice(Math.max(0, prefix - 2), prefix)
  const ctxAfter = a.slice(a.length - suffix, Math.min(a.length, a.length - suffix + 2))

  const startOld = Math.max(1, prefix - ctxBefore.length + 1)
  const countOld = ctxBefore.length + aMid.length + ctxAfter.length
  const startNew = startOld
  const countNew = ctxBefore.length + bMid.length + ctxAfter.length

  const out: string[] = [
    `--- a/${label}`,
    `+++ b/${label}`,
    `@@ -${startOld},${countOld} +${startNew},${countNew} @@`,
  ]
  for (const line of ctxBefore) out.push(` ${line}`)
  for (const line of aMid) out.push(`-${line}`)
  for (const line of bMid) out.push(`+${line}`)
  for (const line of ctxAfter) out.push(` ${line}`)
  return out.join("\n")
}

export function parseUnifiedDiffLines(diff: string): DiffLine[] {
  if (!diff.trim()) return []
  const lines = diff.replace(/\r\n/g, "\n").split("\n")
  const result: DiffLine[] = []
  let oldLine = 0
  let newLine = 0
  for (const line of lines) {
    if (line.startsWith("@@")) {
      const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
      if (match) {
        oldLine = Number(match[1])
        newLine = Number(match[2])
      }
      result.push({ kind: "header", text: line })
      continue
    }
    if (line.startsWith("---") || line.startsWith("+++")) {
      result.push({ kind: "header", text: line })
      continue
    }
    if (line.startsWith("+")) {
      result.push({ kind: "add", text: line, newLine: newLine++ })
      continue
    }
    if (line.startsWith("-")) {
      result.push({ kind: "remove", text: line, oldLine: oldLine++ })
      continue
    }
    result.push({ kind: "context", text: line, oldLine: oldLine++, newLine: newLine++ })
  }
  return result
}
