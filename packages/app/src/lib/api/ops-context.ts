import { apiFetch } from "@/lib/api-client"
import type { components } from "@/generated/openapi"

export type OpsContext = components["schemas"]["OpsContext"]
export type OpsContextRevision = components["schemas"]["OpsContextRevision"]
export type OpsContextProposal = components["schemas"]["OpsContextProposal"]
export type OpsContextScopeType = components["schemas"]["OpsContextScopeType"]

export const OPS_LIMIT_KIB = { global: 8, group: 16, server: 32 } as const

export function opsContentBytes(content: string) {
  return new TextEncoder().encode(content).length
}

export interface OpsContextList {
  items: OpsContext[]
}

export interface OpsContextRevisionList {
  items: OpsContextRevision[]
}

export interface OpsContextProposalList {
  items: OpsContextProposal[]
}

export interface UpsertOpsContextInput {
  scope_type: OpsContextScopeType
  scope_id?: string
  content_markdown: string
  expected_version: number
}

export interface OpsContextCollectionRun {
  task_id: string
  status: string
  server_id: string
}

export const opsContextApi = {
  list(): Promise<OpsContextList> {
    return apiFetch<OpsContextList>("/ops-contexts")
  },
  getForServer(serverId: string): Promise<OpsContextList> {
    return apiFetch<OpsContextList>(`/ops-contexts/server/${encodeURIComponent(serverId)}`)
  },
  history(): Promise<OpsContextRevisionList> {
    return apiFetch<OpsContextRevisionList>("/ops-contexts/history")
  },
  proposals(status: "pending" | "applied" | "dismissed" | "conflict" = "pending"): Promise<OpsContextProposalList> {
    return apiFetch<OpsContextProposalList>(`/ops-contexts/proposals?status=${status}`)
  },
  upsert(input: UpsertOpsContextInput): Promise<OpsContext> {
    return apiFetch<OpsContext>("/ops-contexts", { method: "PUT", body: input })
  },
  reviewProposal(id: string, status: "applied" | "dismissed"): Promise<OpsContextProposal> {
    return apiFetch<OpsContextProposal>(`/ops-contexts/proposals/${encodeURIComponent(id)}/review?status=${status}`, { method: "POST" })
  },
  collectServer(serverId: string): Promise<OpsContextCollectionRun> {
    return apiFetch<OpsContextCollectionRun>(`/ops-contexts/server/${encodeURIComponent(serverId)}/collect`, { method: "POST" })
  },
}
