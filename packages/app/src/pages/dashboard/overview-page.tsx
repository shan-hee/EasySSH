import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"

import { PageHeader } from "@/components/page-header"
import { useAuthReady } from "@/hooks/use-auth-ready"
import { dashboardOverviewQueryOptions } from "@/lib/dashboard-query-options"
import { queryKeys } from "@/lib/query-keys"
import { serversApi } from "@/lib/api/servers"
import { isRouteAllowed } from "@/shell/navigation/route-policy"
import { useRuntime } from "@/shell/runtime/runtime-provider"
import { DashboardDirectory, DIRECTORY_PAGE_SIZE, useDirectoryFilter } from "./components/dashboard-directory"

export default function DashboardPage() {
  const { t } = useTranslation("dashboard")
  const { ready } = useAuthReady()
  const { runtime } = useRuntime()
  const navigate = useNavigate()
  const filter = useDirectoryFilter()
  const { query, country, page, setPage } = filter
  const [search, setSearch] = useState("")
  const canOpen = (path: string) => Boolean(runtime && isRouteAllowed(runtime, path))
  const terminalAllowed = canOpen("/dashboard/terminal")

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
    // Keep the pager mounted on a page turn, but never reuse another search's total.
    placeholderData: (previous, source) => source?.queryKey[2] === search ? previous : undefined,
    staleTime: 30_000,
    refetchOnMount: "always",
  })
  const total = search === query.trim() ? inventory.data?.total : undefined
  useEffect(() => {
    if (total == null || usingRegion || inventory.isPlaceholderData) return
    const last = Math.max(1, Math.ceil(total / DIRECTORY_PAGE_SIZE))
    if (page > last) setPage(last)
  }, [inventory.isPlaceholderData, page, setPage, total, usingRegion])

  return (
    <>
      <PageHeader title={t("title")} />
      <DashboardDirectory
        filter={filter}
        overview={summary.data}
        inventory={(inventory.data?.data ?? []).map(server => ({
          id: server.id,
          name: server.name,
          username: server.username,
          host: server.host,
          port: server.port,
          os: server.os,
          countryCode: server.country_code,
          lastConnected: server.last_connected,
          group: server.group,
          region: server.country || server.region,
        }))}
        total={total ?? 0}
        loading={usingRegion ? summary.isPending : inventory.isPending || inventory.isPlaceholderData || search !== query.trim()}
        refreshing={!ready || summary.isFetching || (!usingRegion && (inventory.isFetching || search !== query.trim()))}
        failed={summary.isError || (!usingRegion && inventory.isError)}
        onRefresh={() => {
          void summary.refetch()
          if (!usingRegion) void inventory.refetch()
        }}
        onConnect={terminalAllowed ? id => navigate(`/dashboard/terminal?serverId=${encodeURIComponent(id)}`) : undefined}
        onOpenSftp={terminalAllowed && canOpen("/dashboard/sftp")
          ? id => navigate(`/dashboard/terminal?sftpPicker=1&serverId=${encodeURIComponent(id)}`)
          : undefined}
        onOpenServers={terminalAllowed ? () => navigate("/dashboard/terminal") : undefined}
        onOpenTasks={canOpen("/dashboard/tasks") ? () => navigate("/dashboard/tasks") : undefined}
      />
    </>
  )
}
