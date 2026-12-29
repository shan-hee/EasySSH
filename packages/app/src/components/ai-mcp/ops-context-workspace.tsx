import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { Folder, Globe, Server as ServerIcon } from "lucide-react"
import { DashboardPageContent } from "@/components/dashboard-page-content"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { SearchInput } from "@/components/ui/input"
import { ListScroll } from "@/components/ui/scroll-area"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { AIConfigAdapter } from "@/hooks/use-ai-config"
import { useAuthReady } from "@/hooks/use-auth-ready"
import { opsContextApi } from "@/lib/api/ops-context"
import { getServerIdentity, loadAllServers } from "@/lib/server-utils"
import { cn } from "@/lib/utils"
import { OpsContextManager } from "./ops-context-manager"
import type { ProfileTarget } from "./ops-context-overview"
import type { ServerGroup, ServerListParams, ServerListResponse } from "@/lib/server-types"
import type { RealtimeEventListener } from "@/components/task-center/task-center-contracts"

export interface OpsContextWorkspaceProps {
  api: { list: (params?: ServerListParams) => Promise<ServerListResponse>; groups: { list: () => Promise<ServerGroup[]> } }
  aiConfig: AIConfigAdapter
  subscribeEvents?: (listener: RealtimeEventListener) => () => void
  initialSelection?: string
  onSelectionChange?: (selection: string) => void
  onAuditWithAI?: (server: import("@/lib/server-types").Server, prompt: string) => void
}

type ProfileFilter = "all" | "documented" | "pending"

const icons = { global: Globe, group: Folder, server: ServerIcon }
const targetKey = (target: ProfileTarget) => target.type + ":" + target.id

export function OpsContextWorkspace({
  api,
  aiConfig,
  subscribeEvents,
  initialSelection,
  onSelectionChange,
  onAuditWithAI,
}: OpsContextWorkspaceProps) {
  const { t } = useTranslation("automation", { keyPrefix: "opsContext" })
  const { ready } = useAuthReady()
  const [selection, setSelection] = useState(initialSelection ?? "")
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState<ProfileFilter>("all")

  useEffect(() => {
    if (initialSelection) {
      setSelection(initialSelection)
    }
  }, [initialSelection])

  const selectTarget = (next: string) => {
    setSelection(next)
    onSelectionChange?.(next)
  }
  const inventory = useQuery({
    queryKey: ["ops-context", "inventory", aiConfig.waitForAuth ? "web" : "desktop"],
    queryFn: async () => {
      const [servers, groups] = await Promise.all([loadAllServers(params => api.list(params)), api.groups.list()])
      return { servers, groups }
    },
    enabled: !aiConfig.waitForAuth || ready,
    staleTime: 0,
    gcTime: 0,
    retry: 1,
  })
  const contexts = useQuery({
    queryKey: ["ops-context", "contexts"],
    queryFn: opsContextApi.list,
    enabled: !aiConfig.waitForAuth || ready,
  })
  const history = useQuery({
    queryKey: ["ops-context", "history"],
    queryFn: opsContextApi.history,
    enabled: !aiConfig.waitForAuth || ready,
  })
  const proposals = useQuery({
    queryKey: ["ops-context", "proposals", "pending"],
    queryFn: () => opsContextApi.proposals("pending"),
    enabled: !aiConfig.waitForAuth || ready,
  })

  useEffect(() => {
    if (!subscribeEvents) return
    return subscribeEvents(event => {
      if (event.type !== "realtime.connected" && !event.type.startsWith("ops_context.collection.") && !event.type.startsWith("terminal.session.")) return
      void contexts.refetch()
      void history.refetch()
      void proposals.refetch()
    })
  }, [contexts, history, proposals, subscribeEvents])
  const { servers = [], groups = [] } = inventory.data ?? {}
  const sections: { label: string; items: ProfileTarget[] }[] = [
    { label: "", items: [{ type: "global", id: "global", label: t("global") }] },
    { label: t("groups"), items: groups.map(group => ({ type: "group", id: group.id, label: group.name })) },
    { label: t("servers"), items: servers.map(server => ({
      type: "server", id: server.id, label: getServerIdentity(server).label, server,
    })) },
  ]
  const items = sections.flatMap(section => section.items)
  const target = items.find(item => targetKey(item) === selection) ?? items[0]
  const documented = new Set<string>()
  for (const entry of contexts.data?.items ?? []) {
    if (entry.content_markdown.trim()) {
      documented.add(entry.scope_type + ":" + (entry.scope_id || "global"))
    }
  }
  const pending = new Map<string, number>()
  for (const entry of proposals.data?.items ?? []) {
    const key = entry.scope_type + ":" + (entry.scope_id || "global")
    pending.set(key, (pending.get(key) ?? 0) + 1)
  }
  const totalPending = proposals.data?.items.length ?? 0
  const query = search.trim().toLowerCase()
  const matchesFilter = (key: string) => {
    if (filter === "documented") return documented.has(key)
    if (filter === "pending") return pending.has(key)
    return true
  }
  const visible = sections.map(section => ({
    ...section,
    items: section.items.filter(item => {
      const key = targetKey(item)
      if (!matchesFilter(key)) return false
      if (!query) return true
      return [item.label, item.server?.host, item.server?.group, ...(item.server?.tags ?? [])]
        .some(value => value?.toLowerCase().includes(query))
    }),
  }))

  return (
    <DashboardPageContent className="workspace-constrained min-h-0 gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {inventory.isLoading && <span role="status">{t("loading")}</span>}
        {inventory.isError && <Button size="sm" variant="outline" onClick={() => void inventory.refetch()}>{t("retry")}</Button>}
      </div>
      <div className="@container min-h-0 flex-1">
        <div className="flex h-full min-w-0 flex-col gap-3 @3xl:flex-row @3xl:gap-6">
          <aside className="hidden w-56 shrink-0 flex-col gap-3 border-r border-divider pr-4 @3xl:flex @5xl:w-64">
            <SearchInput className="shrink-0" aria-label={t("search")} placeholder={t("search")}
              value={search} onChange={event => setSearch(event.target.value)} />
            <div className="grid shrink-0 grid-cols-3 gap-1 rounded-md bg-muted/60 p-0.5 text-xs" role="group" aria-label={t("filterLabel")}>
              {(["all", "documented", "pending"] as const).map(option => {
                const active = filter === option
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilter(option)}
                    className={cn(
                      "flex h-7 items-center justify-center gap-1 rounded px-1.5 font-medium transition-colors",
                      active
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span className="truncate">{t(`filters.${option}`)}</span>
                    {option === "pending" && totalPending > 0 && (
                      <span className="text-[10px] tabular-nums text-caution">{totalPending}</span>
                    )}
                  </button>
                )
              })}
            </div>
            <ListScroll className="min-h-0 flex-1" outside contentClassName="space-y-4 pb-3">
              {visible.every(section => !section.items.length) && <p className="text-sm text-muted-foreground">{t("noMatches")}</p>}
              {visible.map(section => section.items.length > 0 && (
                <section key={section.label} className="space-y-1">
                  {section.label && <h3 className="px-2 pb-1 text-xs text-muted-foreground">{section.label}</h3>}
                  {section.items.map(item => {
                    const Icon = icons[item.type]
                    const key = targetKey(item)
                    const selected = key === targetKey(target)
                    const hasDoc = documented.has(key)
                    return (
                      <button key={key} type="button" aria-current={selected || undefined}
                        onClick={() => selectTarget(key)}
                        className={cn("flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-surface-hover",
                          selected && "bg-surface-selected font-medium")}>
                        <Icon className="size-4 shrink-0 text-muted-foreground" />
                        <span className="truncate" title={item.server?.host ?? item.label}>{item.label}</span>
                        {pending.has(key) ? (
                          <Badge variant="warning" className="ml-auto h-5 px-1.5">{pending.get(key)}</Badge>
                        ) : hasDoc ? (
                          <span
                            className="ml-auto size-1.5 shrink-0 rounded-full bg-status-connected"
                            title={t("filters.documented")}
                            aria-label={t("filters.documented")}
                          />
                        ) : null}
                      </button>
                    )
                  })}
                </section>
              ))}
            </ListScroll>
          </aside>
          <div className="@3xl:hidden">
            <Select value={targetKey(target)} onValueChange={selectTarget}>
              <SelectTrigger className="w-full" aria-label={t("search")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {items.map(item => (
                  <SelectItem key={targetKey(item)} value={targetKey(item)}>
                    {item.type !== "global" && t(item.type) + " · "}{item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {target && <OpsContextManager
            key={targetKey(target)}
            target={target}
            servers={servers}
            contexts={contexts.data?.items ?? []}
            history={history.data?.items ?? []}
            proposals={proposals.data?.items ?? []}
            loading={contexts.isPending || history.isPending || proposals.isPending}
            error={contexts.isError || history.isError || proposals.isError}
            onAuditWithAI={onAuditWithAI}
            onRetry={() => {
              void contexts.refetch()
              void history.refetch()
              void proposals.refetch()
            }}
            onRefresh={() => {
              void contexts.refetch()
              void history.refetch()
              void proposals.refetch()
            }}
          />}
        </div>
      </div>
    </DashboardPageContent>
  )
}
