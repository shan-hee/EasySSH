import { useEffect, useState } from "react"
import { FolderOpen, ListChecks, ScrollText, Terminal } from "lucide-react"
import { useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { Link, useNavigate } from "react-router-dom"

import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { useAuthReady } from "@/hooks/use-auth-ready"
import { dashboardOverviewQueryOptions } from "@/lib/dashboard-query-options"
import { queryKeys } from "@/lib/query-keys"
import { serversApi } from "@/lib/api/servers"
import { isRouteAllowed } from "@/shell/navigation/route-policy"
import { useRuntime } from "@/shell/runtime/runtime-provider"
import { useTerminalStore } from "@/stores/terminal-store"
import { DashboardDirectory, DIRECTORY_PAGE_SIZE, useDirectoryFilter } from "./components/dashboard-directory"

export default function DashboardPage() {
  const { t } = useTranslation("dashboard")
  const { t: nav } = useTranslation("nav")
  const { ready } = useAuthReady()
  const { runtime } = useRuntime()
  const navigate = useNavigate()
  const filter = useDirectoryFilter()
  const { query, country, page, setPage } = filter
  const [search, setSearch] = useState("")
  const canOpen = (path: string) => Boolean(runtime && isRouteAllowed(runtime, path))
  const terminalAllowed = canOpen("/dashboard/terminal")
  const sessions = useTerminalStore(state => state.sessions)
  const activity = useTerminalStore(state => state.lastActivityBySession)
  const activate = useTerminalStore(state => state.setActiveSessionId)

  useEffect(() => {
    const id = window.setTimeout(() => setSearch(query.trim()), query.trim() ? 180 : 0)
    return () => window.clearTimeout(id)
  }, [query])

  const summary = useQuery({
    ...dashboardOverviewQueryOptions(),
    enabled: ready,
    refetchOnMount: "always",
    refetchInterval: 60_000,
  })
  const usingRegion = Boolean(country)
  const inventory = useQuery({
    queryKey: queryKeys.dashboard.inventory(search, page),
    queryFn: () => serversApi.list({ search: search || undefined, page, limit: DIRECTORY_PAGE_SIZE }),
    enabled: ready && !usingRegion && search === query.trim(),
    staleTime: 30_000,
    refetchOnMount: "always",
  })
  const total = inventory.data?.total
  useEffect(() => {
    if (total == null || usingRegion) return
    const last = Math.max(1, Math.ceil(total / DIRECTORY_PAGE_SIZE))
    if (page > last) setPage(last)
  }, [page, setPage, total, usingRegion])

  const tabs = terminalAllowed ? sessions.filter(session => session.type === "terminal" && session.serverId)
    .sort((a, b) => (activity.get(b.id) ?? b.lastActivity) - (activity.get(a.id) ?? a.lastActivity))
    .map(session => ({
      id: session.id, name: session.serverName || session.host, serverId: session.serverId,
      phase: session.status, failed: session.connectionPhase === "failed",
    })) : []

  return (
    <>
      <PageHeader title={t("title")} />
      <DashboardDirectory
        filter={filter}
        overview={summary.data}
        sessions={tabs}
        inventory={(inventory.data?.data ?? []).map(server => ({
          id: server.id, name: server.name, username: server.username, host: server.host, port: server.port,
          lastConnected: server.last_connected, group: server.group, region: server.country || server.region,
        }))}
        total={total ?? 0}
        loading={usingRegion ? summary.isPending : inventory.isPending || search !== query.trim()}
        refreshing={!ready || summary.isFetching || (!usingRegion && (inventory.isFetching || search !== query.trim()))}
        failed={summary.isError || (!usingRegion && inventory.isError)}
        onRefresh={() => {
          void summary.refetch()
          if (!usingRegion) void inventory.refetch()
        }}
        onResume={id => {
          activate(id)
          navigate("/dashboard/terminal")
        }}
        onConnect={terminalAllowed ? id => navigate(`/dashboard/terminal?serverId=${encodeURIComponent(id)}`) : undefined}
        actions={<>
          {terminalAllowed && <Button asChild><Link to="/dashboard/terminal"><Terminal />{t("orbitNewSession")}</Link></Button>}
          {canOpen("/dashboard/sftp") && <Button asChild variant="outline"><Link to="/dashboard/terminal?sftpPicker=1"><FolderOpen />{t("orbitOpenFiles")}</Link></Button>}
          {canOpen("/dashboard/scripts") && <Button asChild variant="ghost"><Link to="/dashboard/scripts"><ScrollText />{nav("scripts")}</Link></Button>}
          {canOpen("/dashboard/tasks") && <Button asChild variant="ghost"><Link to="/dashboard/tasks"><ListChecks />{nav("tasks")}</Link></Button>}
        </>}
      />
    </>
  )
}
