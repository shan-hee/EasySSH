import { ListScroll } from "@/components/ui/scroll-area"
import { useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Cpu, Network, Settings2, Play, Square, RotateCw } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ToolHeader, type ToolDock } from "./terminal-toolbar"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useOptionalSshWorkspace } from "@/components/ssh-workspace/ssh-workspace"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import type { SystemInfoKind } from "@/lib/system-info"
import { cn } from "@/lib/utils"
import { toast } from "@/components/ui/sonner"
import { quoteShellArgument } from "@/lib/shell-quote"
import { PageLoading } from "@/components/page-loading"

const definitions = {
  processes: { icon: Cpu, columns: ["pid", "user", "cpu", "memory", "state", "command"] },
  ports: { icon: Network, columns: ["protocol", "state", "local", "peer", "pid", "process"] },
  services: { icon: Settings2, columns: ["name", "load", "active", "state", "description"] },
} as const

function PortProcessAction({ row, disabled, onTerminate }: {
  row: Record<string, string>
  disabled: boolean
  onTerminate: (pid: string) => void
}) {
  const { t } = useTranslation("terminal")
  const pids = (row.pid ?? "").split(",").map((pid) => pid.trim()).filter((pid) => /^[1-9]\d*$/.test(pid))
  const label = t("systemAction_terminate")

  if (pids.length > 1) {
    return (
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-7" disabled={disabled} title={t("systemPortChooseProcess")} aria-label={`${label} ${row.local}`}>
            <Square className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {pids.map((pid) => (
            <DropdownMenuItem key={pid} variant="destructive" onSelect={() => onTerminate(pid)}>
              <Square className="size-3.5" />
              {t("systemPortTerminatePid", { pid })}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">
          <Button variant="ghost" size="icon" className="size-7" disabled={disabled || pids.length === 0} aria-label={`${label} ${row.local}`} onClick={() => onTerminate(pids[0])}>
            <Square className="size-3.5" />
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{pids.length === 0 ? t("systemPortNoPid") : t("systemPortTerminatePid", { pid: pids[0] })}</TooltipContent>
    </Tooltip>
  )
}

interface SystemToolsPanelProps {
  dock: ToolDock
  connected: boolean
  serverId: string
  sessionLabel: string
  canExecute: boolean
  onExecute: (command: string) => boolean
  onFocusTerminal: () => void
}

export function SystemToolsPanel({ dock, connected, serverId, sessionLabel, canExecute, onExecute, onFocusTerminal }: SystemToolsPanelProps) {
  const { t } = useTranslation("terminal")
  const workspace = useOptionalSshWorkspace()
  const adapter = workspace?.adapters.apiClient?.systemInfo
  if (!adapter) throw new Error("System tools require a systemInfo adapter")
  const client = adapter
  const live = dock.active && connected && !!serverId
  const [kind, setKind] = useState<SystemInfoKind>("processes")
  const [refreshing, setRefreshing] = useState(false)
  const [search, setSearch] = useState("")
  const actionContext = useRef({ serverId, canExecute, onExecute, onFocusTerminal })
  actionContext.current = { serverId, canExecute, onExecute, onFocusTerminal }
  const { confirm, confirmDialog } = useConfirmDialog()
  const { columns } = definitions[kind]
  const query = useQuery({
    queryKey: ["terminal-system-info", workspace?.layout ?? "web", serverId, kind],
    queryFn: () => client.snapshot(serverId, kind),
    enabled: live,
    staleTime: 0,
    retry: false,
    refetchInterval: live ? 5000 : false,
  })
  const needle = search.trim().toLowerCase()
  const rows = query.data?.rows ?? []
  const filtered = needle ? rows.filter(row => Object.values(row).some(value => value.toLowerCase().includes(needle))) : rows

  const runAction = async (row: Record<string, string>, action: "terminate" | "start" | "stop" | "restart", portPid?: string) => {
    const target = action === "terminate" ? (kind === "ports" ? portPid : row.pid) : row.name
    if (!canExecute || query.isError || !target || (action === "terminate" && !/^[1-9]\d*$/.test(target))) return
    const command = action === "terminate"
      ? `kill -TERM -- ${target}`
      : `systemctl ${action} -- ${quoteShellArgument(target)}`
    if (!await confirm({
      title: t(`systemAction_${action}`),
      description: kind === "ports"
        ? t("systemPortTerminateConfirm", { pid: target, address: row.local, protocol: row.protocol, server: sessionLabel, command })
        : t("systemActionConfirm", { target, server: sessionLabel, command }),
      variant: action === "terminate" || action === "stop" ? "destructive" : "default",
    })) return
    const current = actionContext.current
    if (current.serverId !== serverId || !current.canExecute) return
    if (current.onExecute(command)) current.onFocusTerminal()
  }

  return (
    <>
      <Tabs className="min-h-0 flex-1 gap-0" value={kind}
        onValueChange={value => { setKind(value as SystemInfoKind); setSearch("") }}>
        <ToolHeader title={t("systemTools")} target={sessionLabel} search={search} onSearch={setSearch}
          placeholder={t("systemSearch")} refreshing={refreshing} dock={dock}
          refresh={live ? async () => {
            setRefreshing(true)
            try {
              const result = await query.refetch({ cancelRefetch: false })
              if (result.isError) toast.error(t("systemLoadFailed"))
            } finally { setRefreshing(false) }
          } : undefined}
          tabs={
            <TabsList className="h-8 max-w-full shrink-0 justify-start overflow-x-auto rounded-lg bg-muted/60 p-0.5 [scrollbar-width:none]">
              {(Object.keys(definitions) as SystemInfoKind[]).map(key => {
                const Icon = definitions[key].icon
                return <TabsTrigger key={key} value={key} className="shrink-0 px-2 text-xs data-[state=active]:bg-popover data-[state=active]:shadow-xs">
                  <Icon className="hidden size-3.5 @min-[22rem]/dock:block" />{t(`systemTool_${key}`)}
                </TabsTrigger>
              })}
            </TabsList>
          } />
        <TabsContent key={kind} value={kind} className="flex min-h-0 flex-col motion-safe:animate-overlay-content-in">
          {!connected ? <p className="p-6 text-sm text-muted-foreground">{t("systemDisconnected")}</p>
            : query.isPending ? <PageLoading className="min-h-0 py-8" />
            : !query.data ? <ListScroll role="alert" contentClassName="space-y-2 p-4 text-sm">
              <p className="text-destructive">{t("systemLoadFailed")}</p>
              <p className="text-muted-foreground">{t(`systemRequirement_${kind}`)}</p>
              <pre className="whitespace-pre-wrap break-all text-xs">{query.error?.message}</pre>
            </ListScroll>
            : <ListScroll horizontal className="flex-1">
              <Table aria-label={t(`systemTool_${kind}`)} className="bg-popover text-xs tabular-nums">
                <TableHeader className="sticky top-0 z-10">
                  <TableRow className="hover:bg-transparent">
                    {columns.map(column => <TableHead key={column} className="h-9 whitespace-nowrap">{t(`systemColumn_${column}`)}</TableHead>)}
                    <TableHead className="sticky right-0 h-9 bg-table-header text-right">{t("systemActions")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>{filtered.map((row, index) => (
                  <TableRow key={kind === "processes" ? row.pid : kind === "services" ? row.name : `${row.protocol}:${row.local}:${row.pid}:${index}`}
                    className="group">
                    {columns.map(column => (
                      <TableCell key={column} className={cn("h-9 max-w-64 truncate whitespace-nowrap",
                        ["command", "local", "peer"].includes(column) && "font-mono",
                        ["description", "load"].includes(column) && "text-muted-foreground")} title={row[column]}>
                        {row[column] || "—"}
                      </TableCell>
                    ))}
                    <TableCell className="sticky right-0 h-9 bg-popover px-2 py-1 text-right group-hover:bg-table-row-hover">
                      {kind === "ports" ? (
                        <PortProcessAction row={row} disabled={!canExecute || query.isError} onTerminate={(pid) => void runAction(row, "terminate", pid)} />
                      ) : <div className="flex items-center justify-end gap-1">
                        {(kind === "processes" ? ["terminate"] as const : ["start", "stop", "restart"] as const).map((action) => {
                          const ActionIcon = action === "start" ? Play : action === "restart" ? RotateCw : Square
                          return <Button key={action} disabled={!canExecute || query.isError} variant="ghost" size="icon" className="size-7" title={t(`systemAction_${action}`)} aria-label={`${t(`systemAction_${action}`)} ${row.pid ?? row.name}`} onClick={() => void runAction(row, action)}><ActionIcon className="size-3.5" /></Button>
                        })}
                      </div>}
                    </TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
              {filtered.length === 0 && <p className="p-8 text-center text-sm text-muted-foreground">{t("systemEmpty")}</p>}
            </ListScroll>}
          {query.isError && query.data && <p role="alert" className="px-3 py-2 text-xs text-negative">{t("systemLoadFailed")}</p>}
          {query.data?.truncated && <p className="px-3 py-2 text-xs text-muted-foreground">{t("systemTruncated")}</p>}
        </TabsContent>
      </Tabs>
      {confirmDialog}
    </>
  )
}
