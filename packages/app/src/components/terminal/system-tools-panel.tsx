import { ListScroll } from "@/components/ui/scroll-area"
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useVirtualizer } from "@tanstack/react-virtual"
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  FileText,
  FolderSearch,
  MoreHorizontal,
  Network,
  Pause,
  Play,
  Power,
  PowerOff,
  RotateCw,
  Search,
  Settings2,
  Skull,
  Square,
  X,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ToolHeader, type ToolDock } from "./terminal-toolbar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useOptionalSshWorkspace } from "@/components/ssh-workspace/ssh-workspace"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import { writeClipboardText } from "@/lib/clipboard"
import type { SystemInfoKind } from "@/lib/system-info"
import { cn } from "@/lib/utils"
import { toast } from "@/components/ui/sonner"
import { quoteShellArgument } from "@/lib/shell-quote"
import { PageLoading } from "@/components/page-loading"

const WIDE_BREAKPOINT_PX = 576
const TABLE_ROW_HEIGHT = 33
const CARD_ROW_ESTIMATE = 48

const KIND_ICONS: Record<SystemInfoKind, typeof Cpu> = {
  processes: Cpu,
  ports: Network,
  services: Settings2,
}

type ProcessSortKey = "cpu" | "memory" | "pid"
type ProcessFilterKey = "all" | "active"
type PortFilterKey = "all" | "tcp" | "udp" | "external"
type PortSortKey = "port" | "process"
type ServiceFilterKey = "all" | "running" | "failed" | "stopped"
type SortDirection = "asc" | "desc"

type ConfirmAction =
  | "terminate"
  | "forceTerminate"
  | "start"
  | "stop"
  | "restart"
  | "enable"
  | "disable"

function parseNum(value?: string): number {
  const num = Number.parseFloat(value ?? "")
  return Number.isFinite(num) ? num : 0
}

function parsePortPids(raw?: string): string[] {
  return (raw ?? "")
    .split(",")
    .map((pid) => pid.trim())
    .filter((pid) => /^[1-9]\d*$/.test(pid))
}

function parsePortProcessNames(raw?: string): string[] {
  if (!raw) return []
  const names: string[] = []
  const seen = new Set<string>()
  const regex = /\("((?:\\.|[^"\\])*)"\s*,\s*pid=[1-9]\d*/g
  let match: RegExpExecArray | null = regex.exec(raw)
  while (match) {
    const unescaped = match[1].replace(/\\(["\\])/g, "$1")
    if (unescaped && !seen.has(unescaped)) {
      seen.add(unescaped)
      names.push(unescaped)
    }
    match = regex.exec(raw)
  }
  return names
}

function parsePortNumber(local?: string): number {
  if (!local) return Number.MAX_SAFE_INTEGER
  const stripped = local.replace(/%[^:\s]+/g, "")
  const idx = stripped.lastIndexOf(":")
  if (idx < 0) return Number.MAX_SAFE_INTEGER
  const num = Number.parseInt(stripped.slice(idx + 1), 10)
  return Number.isFinite(num) ? num : Number.MAX_SAFE_INTEGER
}

function parsePortLabel(local?: string): string {
  const num = parsePortNumber(local)
  return num === Number.MAX_SAFE_INTEGER ? "" : String(num)
}

function isLoopbackAddress(local?: string): boolean {
  if (!local) return false
  const stripped = local.replace(/%[^:\s]+/g, "")
  const idx = stripped.lastIndexOf(":")
  const host = (idx >= 0 ? stripped.slice(0, idx) : stripped).replace(/^\[|\]$/g, "").toLowerCase()
  return host === "::1" || host === "localhost" || host.startsWith("127.")
}

function isKernelThread(command?: string): boolean {
  const trimmed = (command ?? "").trim()
  return trimmed.startsWith("[") && trimmed.endsWith("]")
}

function extractCommandTitle(command?: string): string {
  const trimmed = (command ?? "").trim()
  if (!trimmed) return "—"
  if (isKernelThread(trimmed)) return trimmed
  const firstToken = trimmed.split(/\s+/)[0] ?? trimmed
  const lastSlash = firstToken.lastIndexOf("/")
  return lastSlash >= 0 && lastSlash < firstToken.length - 1
    ? firstToken.slice(lastSlash + 1)
    : firstToken
}

function formatServiceDisplayName(name?: string): string {
  if (!name) return "—"
  return name.endsWith(".service") ? name.slice(0, -".service".length) : name
}

function getServiceCategory(row: Record<string, string>): "running" | "failed" | "stopped" {
  if (row.active === "failed" || row.state === "failed") return "failed"
  if (row.state === "running") return "running"
  return "stopped"
}

function isServiceActive(row: Record<string, string>): boolean {
  return row.active === "active" || row.state === "running"
}

function getServiceDotClass(row: Record<string, string>): string {
  if (row.active === "failed" || row.state === "failed") return "bg-destructive"
  if (row.state === "running") return "bg-emerald-500"
  if (row.active === "activating" || row.active === "reloading" || row.active === "deactivating") {
    return "bg-amber-500"
  }
  return "bg-muted-foreground/50"
}

function getCpuClass(cpu: number): string {
  if (cpu >= 80) return "text-destructive font-medium"
  if (cpu >= 30) return "text-amber-600 dark:text-amber-400 font-medium"
  return "text-foreground"
}

function getMemClass(mem: number): string {
  if (mem >= 50) return "text-destructive font-medium"
  if (mem >= 20) return "text-amber-600 dark:text-amber-400 font-medium"
  return "text-muted-foreground"
}

function getRowKey(kind: SystemInfoKind, row: Record<string, string>, index: number): string {
  if (kind === "processes") return row.pid || `proc-${index}`
  if (kind === "services") return row.name || `svc-${index}`
  return `${row.protocol}:${row.local}:${row.pid}:${index}`
}

interface RowCallbacks {
  onMenuOpenChange: (open: boolean) => void
  onConfirmAction: (row: Record<string, string>, action: ConfirmAction, portPid?: string) => void
  onDirectCommand: (command: string, toastMessage: string) => void
  onInspectPid: (pid: string) => void
  onCopy: (text: string, label: string) => void
}

function ProcessActions({
  row,
  disabled,
  callbacks,
}: {
  row: Record<string, string>
  disabled: boolean
  callbacks: RowCallbacks
}) {
  const { t } = useTranslation("terminal")
  const pid = (row.pid ?? "").trim()
  const validPid = /^[1-9]\d*$/.test(pid)

  return (
    <div className="flex items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-6 text-muted-foreground hover:text-destructive"
        disabled={disabled || !validPid}
        title={t("systemAction_terminate")}
        aria-label={`${t("systemAction_terminate")} ${pid}`}
        onClick={() => callbacks.onConfirmAction(row, "terminate")}
      >
        <Square className="size-3" />
      </Button>

      <DropdownMenu modal={false} onOpenChange={callbacks.onMenuOpenChange}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6 text-muted-foreground hover:text-foreground"
            title={t("systemMoreActions")}
            aria-label={t("systemMoreActions")}
          >
            <MoreHorizontal className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuItem
            disabled={disabled || !validPid}
            onSelect={() =>
              callbacks.onDirectCommand(
                `lsof -p ${pid} 2>/dev/null || ls -l /proc/${pid}/fd`,
                t("systemCommandSentToTerminal"),
              )
            }
          >
            <FolderSearch className="size-3.5" />
            {t("systemAction_openFiles")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => callbacks.onCopy(pid, t("systemColumn_pid"))}>
            <Copy className="size-3.5" />
            {t("systemCopyPid")}
          </DropdownMenuItem>
          {row.command && (
            <DropdownMenuItem onSelect={() => callbacks.onCopy(row.command, t("systemColumn_command"))}>
              <Copy className="size-3.5" />
              {t("systemCopyCommand")}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={disabled || !validPid}
            variant="destructive"
            onSelect={() => callbacks.onConfirmAction(row, "terminate")}
          >
            <Square className="size-3.5" />
            {t("systemAction_terminate")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={disabled || !validPid}
            variant="destructive"
            onSelect={() => callbacks.onConfirmAction(row, "forceTerminate")}
          >
            <Skull className="size-3.5" />
            {t("systemAction_forceTerminate")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function PortActions({
  row,
  disabled,
  callbacks,
}: {
  row: Record<string, string>
  disabled: boolean
  callbacks: RowCallbacks
}) {
  const { t } = useTranslation("terminal")
  const pids = parsePortPids(row.pid)
  const portNum = parsePortLabel(row.local)

  return (
    <div className="flex items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
      {pids.length > 1 ? (
        <DropdownMenu modal={false} onOpenChange={callbacks.onMenuOpenChange}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-6 text-muted-foreground hover:text-destructive"
              disabled={disabled}
              title={t("systemPortChooseProcess")}
              aria-label={`${t("systemAction_terminate")} ${row.local}`}
            >
              <Square className="size-3" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {pids.map((pid) => (
              <DropdownMenuItem
                key={pid}
                variant="destructive"
                onSelect={() => callbacks.onConfirmAction(row, "terminate", pid)}
              >
                <Square className="size-3.5" />
                {t("systemPortTerminatePid", { pid })}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-6 text-muted-foreground hover:text-destructive"
          disabled={disabled || pids.length === 0}
          title={pids.length === 0 ? t("systemPortNoPid") : t("systemPortTerminatePid", { pid: pids[0] })}
          aria-label={`${t("systemAction_terminate")} ${row.local}`}
          onClick={() => callbacks.onConfirmAction(row, "terminate", pids[0])}
        >
          <Square className="size-3" />
        </Button>
      )}

      <DropdownMenu modal={false} onOpenChange={callbacks.onMenuOpenChange}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6 text-muted-foreground hover:text-foreground"
            title={t("systemMoreActions")}
            aria-label={t("systemMoreActions")}
          >
            <MoreHorizontal className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          {pids.length > 0 && (
            <>
              {pids.map((pid) => (
                <DropdownMenuItem key={`inspect-${pid}`} onSelect={() => callbacks.onInspectPid(pid)}>
                  <Cpu className="size-3.5" />
                  {pids.length > 1
                    ? t("systemPortInspectPid", { pid })
                    : t("systemPortInspectProcess")}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
            </>
          )}
          {row.local && (
            <DropdownMenuItem onSelect={() => callbacks.onCopy(row.local, t("systemColumn_local"))}>
              <Copy className="size-3.5" />
              {t("systemCopyAddress")}
            </DropdownMenuItem>
          )}
          {portNum && (
            <DropdownMenuItem onSelect={() => callbacks.onCopy(portNum, t("systemTool_ports"))}>
              <Copy className="size-3.5" />
              {t("systemCopyPort")}
            </DropdownMenuItem>
          )}
          {pids.length > 0 && (
            <>
              <DropdownMenuSeparator />
              {pids.map((pid) => (
                <DropdownMenuItem
                  key={`force-${pid}`}
                  disabled={disabled}
                  variant="destructive"
                  onSelect={() => callbacks.onConfirmAction(row, "forceTerminate", pid)}
                >
                  <Skull className="size-3.5" />
                  {pids.length > 1
                    ? t("systemPortForceTerminatePid", { pid })
                    : t("systemAction_forceTerminate")}
                </DropdownMenuItem>
              ))}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function ServiceActions({
  row,
  disabled,
  callbacks,
}: {
  row: Record<string, string>
  disabled: boolean
  callbacks: RowCallbacks
}) {
  const { t } = useTranslation("terminal")
  const active = isServiceActive(row)
  const quotedName = quoteShellArgument(row.name ?? "")

  return (
    <div className="flex items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-6 text-muted-foreground hover:text-foreground"
        disabled={disabled || !row.name}
        title={t("systemAction_logs")}
        aria-label={`${t("systemAction_logs")} ${row.name}`}
        onClick={() =>
          callbacks.onDirectCommand(
            `journalctl -u ${quotedName} -n 100 -f`,
            t("systemServiceLogsSent", { name: formatServiceDisplayName(row.name) }),
          )
        }
      >
        <FileText className="size-3.5" />
      </Button>

      <Button
        type="button"
        variant="ghost"
        size="icon"
        className={cn(
          "size-6",
          active
            ? "text-muted-foreground hover:text-foreground"
            : "text-emerald-600 hover:bg-emerald-500/10 hover:text-emerald-600 dark:text-emerald-400",
        )}
        disabled={disabled || !row.name}
        title={t(active ? "systemAction_restart" : "systemAction_start")}
        aria-label={`${t(active ? "systemAction_restart" : "systemAction_start")} ${row.name}`}
        onClick={() => callbacks.onConfirmAction(row, active ? "restart" : "start")}
      >
        {active ? <RotateCw className="size-3.5" /> : <Play className="size-3.5" />}
      </Button>

      <DropdownMenu modal={false} onOpenChange={callbacks.onMenuOpenChange}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6 text-muted-foreground hover:text-foreground"
            title={t("systemMoreActions")}
            aria-label={t("systemMoreActions")}
          >
            <MoreHorizontal className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuItem
            disabled={disabled || !row.name}
            onSelect={() =>
              callbacks.onDirectCommand(
                `journalctl -u ${quotedName} -n 100 -f`,
                t("systemServiceLogsSent", { name: formatServiceDisplayName(row.name) }),
              )
            }
          >
            <FileText className="size-3.5" />
            {t("systemAction_logs")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={disabled || !row.name}
            onSelect={() =>
              callbacks.onDirectCommand(
                `systemctl status --no-pager -- ${quotedName}`,
                t("systemCommandSentToTerminal"),
              )
            }
          >
            <Activity className="size-3.5" />
            {t("systemAction_status")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {!active && (
            <DropdownMenuItem
              disabled={disabled || !row.name}
              onSelect={() => callbacks.onConfirmAction(row, "start")}
            >
              <Play className="size-3.5" />
              {t("systemAction_start")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            disabled={disabled || !row.name}
            onSelect={() => callbacks.onConfirmAction(row, "restart")}
          >
            <RotateCw className="size-3.5" />
            {t("systemAction_restart")}
          </DropdownMenuItem>
          {active && (
            <DropdownMenuItem
              disabled={disabled || !row.name}
              variant="destructive"
              onSelect={() => callbacks.onConfirmAction(row, "stop")}
            >
              <Square className="size-3.5" />
              {t("systemAction_stop")}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={disabled || !row.name}
            onSelect={() => callbacks.onConfirmAction(row, "enable")}
          >
            <Power className="size-3.5" />
            {t("systemAction_enable")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={disabled || !row.name}
            onSelect={() => callbacks.onConfirmAction(row, "disable")}
          >
            <PowerOff className="size-3.5" />
            {t("systemAction_disable")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => callbacks.onCopy(row.name ?? "", t("systemColumn_name"))}>
            <Copy className="size-3.5" />
            {t("systemCopyServiceName")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

interface SystemToolsViewportProps {
  kind: SystemInfoKind
  isWide: boolean
  rows: Record<string, string>[]
  actionsDisabled: boolean
  expandedKey: string | null
  onToggleExpand: (key: string) => void
  processSort: { key: ProcessSortKey; dir: SortDirection }
  portSort: { key: PortSortKey; dir: SortDirection }
  onToggleProcessSort: (key: ProcessSortKey) => void
  onTogglePortSort: (key: PortSortKey) => void
  callbacks: RowCallbacks
}

const SystemToolsViewport = memo(function SystemToolsViewport({
  kind,
  isWide,
  rows,
  actionsDisabled,
  expandedKey,
  onToggleExpand,
  processSort,
  portSort,
  onToggleProcessSort,
  onTogglePortSort,
  callbacks,
}: SystemToolsViewportProps) {
  "use no memo"

  const { t } = useTranslation("terminal")
  const scrollRef = useRef<HTMLDivElement>(null)

  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => (isWide ? TABLE_ROW_HEIGHT : CARD_ROW_ESTIMATE),
    overscan: 10,
    getItemKey: (index) => getRowKey(kind, rows[index], index),
  })

  const virtualItems = virtualizer.getVirtualItems()
  const totalSize = virtualizer.getTotalSize()
  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0
  const paddingBottom =
    virtualItems.length > 0 ? Math.max(0, totalSize - virtualItems[virtualItems.length - 1].end) : 0

  const sortArrow = (dir: SortDirection) =>
    dir === "desc" ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />

  if (!isWide) {
    return (
      <ListScroll ref={scrollRef} className="flex-1" contentClassName="px-2 py-1">
        <div className="relative w-full" style={{ height: totalSize }}>
          {virtualItems.map((virtualRow) => {
            const index = virtualRow.index
            const row = rows[index]
            const rowKey = getRowKey(kind, row, index)
            const expanded = expandedKey === rowKey

            return (
              <div
                key={virtualRow.key}
                data-index={index}
                ref={virtualizer.measureElement}
                style={{ transform: `translateY(${virtualRow.start}px)` }}
                className="absolute top-0 left-0 w-full border-b border-border/50 py-1.5 transition-colors hover:bg-muted/30"
              >
                {kind === "processes" && (() => {
                  const cpu = parseNum(row.cpu)
                  const mem = parseNum(row.memory)
                  const title = extractCommandTitle(row.command)
                  return (
                    <>
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => onToggleExpand(rowKey)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault()
                            onToggleExpand(rowKey)
                          }
                        }}
                        className="cursor-pointer rounded px-1"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex min-w-0 items-center gap-1.5">
                            {expanded ? (
                              <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
                            ) : (
                              <ChevronRight className="size-3 shrink-0 text-muted-foreground/60" />
                            )}
                            <span className="truncate text-xs font-medium" title={row.command}>
                              {title}
                            </span>
                            <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
                              #{row.pid}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                            <span className={cn("text-[11px]", getCpuClass(cpu))} title={t("systemColumn_cpu")}>
                              {row.cpu}%
                            </span>
                            <span className={cn("text-[11px]", getMemClass(mem))} title={t("systemColumn_memory")}>
                              {row.memory}%
                            </span>
                            <ProcessActions row={row} disabled={actionsDisabled} callbacks={callbacks} />
                          </div>
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 pl-4 text-[11px] text-muted-foreground">
                          <span className="shrink-0">{row.user}</span>
                          <span className="opacity-40">·</span>
                          <span className="shrink-0 font-mono text-[10px]">{row.state}</span>
                          <span className="opacity-40">·</span>
                          <span className="min-w-0 flex-1 truncate font-mono text-[10px]" title={row.command}>
                            {row.command}
                          </span>
                        </div>
                      </div>
                      {expanded && row.command && (
                        <div className="mt-1.5 ml-4 mr-1 rounded bg-muted/60 px-2 py-1.5 font-mono text-[11px] break-all text-foreground">
                          {row.command}
                        </div>
                      )}
                    </>
                  )
                })()}

                {kind === "ports" && (() => {
                  const procNames = parsePortProcessNames(row.process)
                  const pids = parsePortPids(row.pid)
                  const proto = (row.protocol ?? "").toUpperCase()
                  const external = !isLoopbackAddress(row.local)
                  return (
                    <>
                      <div className="flex items-center justify-between gap-1.5 px-1">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={cn(
                              "shrink-0 rounded px-1 py-0.5 font-mono text-[10px] font-medium leading-none",
                              proto.startsWith("TCP")
                                ? "bg-primary/10 text-primary"
                                : "bg-muted text-muted-foreground",
                            )}
                          >
                            {proto || "—"}
                          </span>
                          <button
                            type="button"
                            onClick={() => callbacks.onCopy(row.local, t("systemColumn_local"))}
                            title={t("systemClickToCopyAddress")}
                            className="min-w-0 truncate rounded px-0.5 font-mono text-xs font-medium tabular-nums hover:bg-muted"
                          >
                            {row.local || "—"}
                          </button>
                          {!external && (
                            <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] leading-none text-muted-foreground">
                              {t("systemPortLocalBadge")}
                            </span>
                          )}
                        </div>
                        <PortActions row={row} disabled={actionsDisabled} callbacks={callbacks} />
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 px-1 text-[11px] text-muted-foreground">
                        <span className="min-w-0 truncate text-foreground/80" title={row.process || undefined}>
                          {procNames.length > 0 ? procNames.join(", ") : row.process || "—"}
                        </span>
                        {pids.map((pid) => (
                          <button
                            key={pid}
                            type="button"
                            onClick={() => callbacks.onInspectPid(pid)}
                            title={t("systemPortInspectPid", { pid })}
                            className="shrink-0 rounded bg-muted/80 px-1 py-0.5 font-mono text-[10px] leading-none tabular-nums text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            PID {pid}
                          </button>
                        ))}
                        {row.state && (
                          <span className="ml-auto shrink-0 font-mono text-[10px] opacity-70">{row.state}</span>
                        )}
                      </div>
                    </>
                  )
                })()}

                {kind === "services" && (() => {
                  const displayName = formatServiceDisplayName(row.name)
                  const cat = getServiceCategory(row)
                  return (
                    <>
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => onToggleExpand(rowKey)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault()
                            onToggleExpand(rowKey)
                          }
                        }}
                        className="cursor-pointer rounded px-1"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span
                              className={cn("size-2 shrink-0 rounded-full", getServiceDotClass(row))}
                              title={`${row.active}/${row.state}`}
                            />
                            <span className="truncate text-xs font-medium" title={row.name}>
                              {displayName}
                            </span>
                            <span
                              className={cn(
                                "shrink-0 rounded px-1 py-0.5 text-[10px] leading-none",
                                cat === "failed"
                                  ? "bg-destructive/15 text-destructive"
                                  : cat === "running"
                                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                                    : "bg-muted text-muted-foreground",
                              )}
                            >
                              {row.state || row.active}
                            </span>
                          </div>
                          <ServiceActions row={row} disabled={actionsDisabled} callbacks={callbacks} />
                        </div>
                        {row.description && (
                          <p
                            className={cn(
                              "mt-0.5 pl-3.5 text-[11px] text-muted-foreground",
                              !expanded && "truncate",
                            )}
                            title={row.description}
                          >
                            {row.description}
                          </p>
                        )}
                      </div>
                      {expanded && (
                        <div className="mt-1 ml-4 mr-1 flex flex-wrap gap-x-3 gap-y-0.5 rounded bg-muted/50 px-2 py-1 text-[10px] text-muted-foreground">
                          <span className="font-mono">{row.name}</span>
                          <span>
                            {t("systemColumn_load")}: {row.load || "—"}
                          </span>
                          <span>
                            {t("systemColumn_active")}: {row.active || "—"}
                          </span>
                        </div>
                      )}
                    </>
                  )
                })()}
              </div>
            )
          })}
        </div>
      </ListScroll>
    )
  }

  const colSpan = kind === "services" ? 4 : 7

  return (
    <ListScroll ref={scrollRef} horizontal className="flex-1">
      <Table aria-label={t(`systemTool_${kind}`)} className="bg-popover text-xs tabular-nums">
        <TableHeader className="sticky top-0 z-10">
          <TableRow className="hover:bg-transparent">
            {kind === "processes" && (
              <>
                <TableHead className="h-8 w-20 whitespace-nowrap">
                  <button
                    type="button"
                    className="inline-flex items-center gap-0.5 hover:text-foreground"
                    onClick={() => onToggleProcessSort("pid")}
                  >
                    {t("systemColumn_pid")}
                    {processSort.key === "pid" && sortArrow(processSort.dir)}
                  </button>
                </TableHead>
                <TableHead className="h-8 whitespace-nowrap">{t("systemColumn_user")}</TableHead>
                <TableHead className="h-8 w-20 whitespace-nowrap text-right">
                  <button
                    type="button"
                    className="inline-flex items-center gap-0.5 hover:text-foreground"
                    onClick={() => onToggleProcessSort("cpu")}
                  >
                    {t("systemColumn_cpu")}
                    {processSort.key === "cpu" && sortArrow(processSort.dir)}
                  </button>
                </TableHead>
                <TableHead className="h-8 w-20 whitespace-nowrap text-right">
                  <button
                    type="button"
                    className="inline-flex items-center gap-0.5 hover:text-foreground"
                    onClick={() => onToggleProcessSort("memory")}
                  >
                    {t("systemColumn_memory")}
                    {processSort.key === "memory" && sortArrow(processSort.dir)}
                  </button>
                </TableHead>
                <TableHead className="h-8 w-16 whitespace-nowrap">{t("systemColumn_state")}</TableHead>
                <TableHead className="h-8 whitespace-nowrap">{t("systemColumn_command")}</TableHead>
              </>
            )}
            {kind === "ports" && (
              <>
                <TableHead className="h-8 w-16 whitespace-nowrap">{t("systemColumn_protocol")}</TableHead>
                <TableHead className="h-8 whitespace-nowrap">
                  <button
                    type="button"
                    className="inline-flex items-center gap-0.5 hover:text-foreground"
                    onClick={() => onTogglePortSort("port")}
                  >
                    {t("systemColumn_local")}
                    {portSort.key === "port" && sortArrow(portSort.dir)}
                  </button>
                </TableHead>
                <TableHead className="h-8 whitespace-nowrap">{t("systemColumn_state")}</TableHead>
                <TableHead className="h-8 whitespace-nowrap">
                  <button
                    type="button"
                    className="inline-flex items-center gap-0.5 hover:text-foreground"
                    onClick={() => onTogglePortSort("process")}
                  >
                    {t("systemColumn_process")}
                    {portSort.key === "process" && sortArrow(portSort.dir)}
                  </button>
                </TableHead>
                <TableHead className="h-8 whitespace-nowrap">{t("systemColumn_pid")}</TableHead>
                <TableHead className="h-8 whitespace-nowrap">{t("systemColumn_peer")}</TableHead>
              </>
            )}
            {kind === "services" && (
              <>
                <TableHead className="h-8 whitespace-nowrap">{t("systemColumn_name")}</TableHead>
                <TableHead className="h-8 w-28 whitespace-nowrap">{t("systemColumn_state")}</TableHead>
                <TableHead className="h-8 whitespace-nowrap">{t("systemColumn_description")}</TableHead>
              </>
            )}
            <TableHead className="sticky right-0 h-8 bg-table-header text-right">
              {t("systemActions")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {paddingTop > 0 && (
            <TableRow aria-hidden="true" className="border-0 hover:bg-transparent">
              <TableCell colSpan={colSpan} style={{ height: paddingTop, padding: 0 }} />
            </TableRow>
          )}
          {virtualItems.map((virtualRow) => {
            const row = rows[virtualRow.index]

            if (kind === "processes") {
              const cpu = parseNum(row.cpu)
              const mem = parseNum(row.memory)
              return (
                <TableRow key={virtualRow.key} className="group h-[33px]">
                  <TableCell className="py-1 font-mono text-muted-foreground">{row.pid}</TableCell>
                  <TableCell className="max-w-28 truncate py-1">{row.user || "—"}</TableCell>
                  <TableCell className={cn("py-1 text-right", getCpuClass(cpu))}>{row.cpu}</TableCell>
                  <TableCell className={cn("py-1 text-right", getMemClass(mem))}>{row.memory}</TableCell>
                  <TableCell className="py-1 font-mono text-muted-foreground">{row.state || "—"}</TableCell>
                  <TableCell className="max-w-[28rem] truncate py-1 font-mono" title={row.command}>
                    {row.command || "—"}
                  </TableCell>
                  <TableCell className="sticky right-0 bg-popover px-2 py-0.5 text-right group-hover:bg-table-row-hover">
                    <ProcessActions row={row} disabled={actionsDisabled} callbacks={callbacks} />
                  </TableCell>
                </TableRow>
              )
            }

            if (kind === "ports") {
              const procNames = parsePortProcessNames(row.process)
              const pids = parsePortPids(row.pid)
              return (
                <TableRow key={virtualRow.key} className="group h-[33px]">
                  <TableCell className="py-1 font-mono uppercase text-muted-foreground">
                    {row.protocol || "—"}
                  </TableCell>
                  <TableCell className="py-1 font-mono">
                    <button
                      type="button"
                      onClick={() => callbacks.onCopy(row.local, t("systemColumn_local"))}
                      title={t("systemClickToCopyAddress")}
                      className="rounded px-0.5 hover:bg-muted"
                    >
                      {row.local || "—"}
                    </button>
                  </TableCell>
                  <TableCell className="py-1 font-mono text-muted-foreground">
                    {row.state || "—"}
                  </TableCell>
                  <TableCell className="max-w-52 truncate py-1" title={row.process || undefined}>
                    {procNames.length > 0 ? procNames.join(", ") : row.process || "—"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap py-1">
                    {pids.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {pids.map((pid) => (
                          <button
                            key={pid}
                            type="button"
                            onClick={() => callbacks.onInspectPid(pid)}
                            title={t("systemPortInspectPid", { pid })}
                            className="rounded bg-muted/80 px-1 py-0.5 font-mono text-[10px] hover:bg-muted hover:text-foreground"
                          >
                            {pid}
                          </button>
                        ))}
                      </div>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="max-w-40 truncate py-1 font-mono text-muted-foreground" title={row.peer}>
                    {row.peer || "—"}
                  </TableCell>
                  <TableCell className="sticky right-0 bg-popover px-2 py-0.5 text-right group-hover:bg-table-row-hover">
                    <PortActions row={row} disabled={actionsDisabled} callbacks={callbacks} />
                  </TableCell>
                </TableRow>
              )
            }

            const cat = getServiceCategory(row)
            return (
              <TableRow key={virtualRow.key} className="group h-[33px]">
                <TableCell className="max-w-64 truncate py-1 font-medium" title={row.name}>
                  <span className="inline-flex items-center gap-1.5">
                    <span className={cn("size-2 shrink-0 rounded-full", getServiceDotClass(row))} />
                    <span className="truncate">{formatServiceDisplayName(row.name)}</span>
                  </span>
                </TableCell>
                <TableCell className="whitespace-nowrap py-1">
                  <span
                    className={cn(
                      "rounded px-1.5 py-0.5 text-[11px]",
                      cat === "failed"
                        ? "bg-destructive/15 text-destructive"
                        : cat === "running"
                          ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                          : "bg-muted text-muted-foreground",
                    )}
                    title={`${row.load} / ${row.active} / ${row.state}`}
                  >
                    {row.state || row.active || "—"}
                  </span>
                </TableCell>
                <TableCell className="max-w-[28rem] truncate py-1 text-muted-foreground" title={row.description}>
                  {row.description || "—"}
                </TableCell>
                <TableCell className="sticky right-0 bg-popover px-2 py-0.5 text-right group-hover:bg-table-row-hover">
                  <ServiceActions row={row} disabled={actionsDisabled} callbacks={callbacks} />
                </TableCell>
              </TableRow>
            )
          })}
          {paddingBottom > 0 && (
            <TableRow aria-hidden="true" className="border-0 hover:bg-transparent">
              <TableCell colSpan={colSpan} style={{ height: paddingBottom, padding: 0 }} />
            </TableRow>
          )}
        </TableBody>
      </Table>
    </ListScroll>
  )
})

interface SystemToolsPanelProps {
  dock: ToolDock
  connected: boolean
  serverId: string
  sessionLabel: string
  canExecute: boolean
  onExecute: (command: string) => boolean
  onFocusTerminal: () => void
}

export function SystemToolsPanel({
  dock,
  connected,
  serverId,
  sessionLabel,
  canExecute,
  onExecute,
  onFocusTerminal,
}: SystemToolsPanelProps) {
  const { t } = useTranslation("terminal")
  const workspace = useOptionalSshWorkspace()
  const adapter = workspace?.adapters.apiClient?.systemInfo
  if (!adapter) throw new Error("System tools require a systemInfo adapter")
  const client = adapter

  const containerRef = useRef<HTMLDivElement>(null)
  const [isWide, setIsWide] = useState(
    () => dock.position === "top" || dock.position === "bottom",
  )

  useEffect(() => {
    const node = containerRef.current
    if (!node) return
    const update = () => {
      const next = node.clientWidth >= WIDE_BREAKPOINT_PX
      setIsWide((prev) => (prev === next ? prev : next))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [dock.active])

  const [kind, setKind] = useState<SystemInfoKind>("processes")
  const [refreshing, setRefreshing] = useState(false)
  const [autoRefreshPaused, setAutoRefreshPaused] = useState(false)
  const [openMenus, setOpenMenus] = useState(0)
  const [search, setSearch] = useState("")
  const [expandedKey, setExpandedKey] = useState<string | null>(null)
  const [countsByKind, setCountsByKind] = useState<Partial<Record<SystemInfoKind, number>>>({})

  const [processFilter, setProcessFilter] = useState<ProcessFilterKey>("all")
  const [processSort, setProcessSort] = useState<{ key: ProcessSortKey; dir: SortDirection }>({
    key: "cpu",
    dir: "desc",
  })
  const [portFilter, setPortFilter] = useState<PortFilterKey>("all")
  const [portSort, setPortSort] = useState<{ key: PortSortKey; dir: SortDirection }>({
    key: "port",
    dir: "asc",
  })
  const [serviceFilter, setServiceFilter] = useState<ServiceFilterKey>("all")

  const actionContext = useRef({ serverId, canExecute, onExecute, onFocusTerminal, kind, sessionLabel })
  actionContext.current = { serverId, canExecute, onExecute, onFocusTerminal, kind, sessionLabel }
  const { confirm, confirmDialog } = useConfirmDialog()

  const live = dock.active && connected && !!serverId
  const query = useQuery({
    queryKey: ["terminal-system-info", workspace?.layout ?? "web", serverId, kind],
    queryFn: () => client.snapshot(serverId, kind),
    enabled: live,
    staleTime: 0,
    retry: false,
    refetchInterval: live && !autoRefreshPaused && openMenus === 0 ? 5000 : false,
  })

  useEffect(() => {
    setCountsByKind({})
    setExpandedKey(null)
  }, [serverId])

  useEffect(() => {
    if (query.data) {
      const count = query.data.rows.length
      setCountsByKind((prev) => (prev[kind] === count ? prev : { ...prev, [kind]: count }))
    }
  }, [kind, query.data])

  const handleMenuOpenChange = useCallback((open: boolean) => {
    setOpenMenus((prev) => Math.max(0, prev + (open ? 1 : -1)))
  }, [])

  const handleCopy = useCallback(
    async (text: string, label: string) => {
      if (!text) return
      try {
        await writeClipboardText(text)
        toast.success(t("systemCopied", { label }))
      } catch {
        toast.error(t("systemCopyFailed"))
      }
    },
    [t],
  )

  const handleDirectCommand = useCallback((command: string, toastMessage: string) => {
    const current = actionContext.current
    if (!current.canExecute) return
    if (current.onExecute(command)) {
      current.onFocusTerminal()
      toast.success(toastMessage)
    }
  }, [])

  const handleInspectPid = useCallback((pid: string) => {
    setKind("processes")
    setProcessFilter("all")
    setSearch(pid)
    setExpandedKey(pid)
  }, [])

  const runConfirmAction = useCallback(
    async (row: Record<string, string>, action: ConfirmAction, portPid?: string) => {
      const ctx = actionContext.current
      const isKill = action === "terminate" || action === "forceTerminate"
      const target = isKill ? (ctx.kind === "ports" ? portPid : row.pid) : row.name
      if (!ctx.canExecute || !target || (isKill && !/^[1-9]\d*$/.test(target))) return

      const command =
        action === "terminate"
          ? `kill -TERM -- ${target}`
          : action === "forceTerminate"
            ? `kill -9 -- ${target}`
            : `systemctl ${action} -- ${quoteShellArgument(target)}`

      const targetServerId = ctx.serverId
      const confirmed = await confirm({
        title: t(`systemAction_${action}`),
        description:
          ctx.kind === "ports" && isKill
            ? t("systemPortTerminateConfirm", {
                pid: target,
                address: row.local,
                protocol: row.protocol,
                server: ctx.sessionLabel,
                command,
              })
            : t("systemActionConfirm", { target, server: ctx.sessionLabel, command }),
        variant:
          action === "terminate" || action === "forceTerminate" || action === "stop" || action === "disable"
            ? "destructive"
            : "default",
      })
      if (!confirmed) return
      const current = actionContext.current
      if (current.serverId !== targetServerId || !current.canExecute) return
      if (current.onExecute(command)) current.onFocusTerminal()
    },
    [confirm, t],
  )

  const rowCallbacks = useMemo<RowCallbacks>(
    () => ({
      onMenuOpenChange: handleMenuOpenChange,
      onConfirmAction: (row, action, portPid) => {
        void runConfirmAction(row, action, portPid)
      },
      onDirectCommand: handleDirectCommand,
      onInspectPid: handleInspectPid,
      onCopy: (text, label) => {
        void handleCopy(text, label)
      },
    }),
    [handleCopy, handleDirectCommand, handleInspectPid, handleMenuOpenChange, runConfirmAction],
  )

  const handleToggleExpand = useCallback((key: string) => {
    setExpandedKey((prev) => (prev === key ? null : key))
  }, [])

  const toggleProcessSort = useCallback((key: ProcessSortKey) => {
    setProcessSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "desc" ? "asc" : "desc" }
        : { key, dir: key === "pid" ? "asc" : "desc" },
    )
  }, [])

  const togglePortSort = useCallback((key: PortSortKey) => {
    setPortSort((prev) =>
      prev.key === key ? { key, dir: prev.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" },
    )
  }, [])

  const rows = useMemo(() => query.data?.rows ?? [], [query.data?.rows])
  const needle = search.trim().toLowerCase()

  const processCounts = useMemo(() => {
    if (kind !== "processes") return { all: 0, active: 0 }
    let active = 0
    for (const row of rows) {
      if (!isKernelThread(row.command) && (parseNum(row.cpu) > 0 || parseNum(row.memory) >= 0.1)) {
        active++
      }
    }
    return { all: rows.length, active }
  }, [kind, rows])

  const portCounts = useMemo(() => {
    if (kind !== "ports") return { all: 0, tcp: 0, udp: 0, external: 0 }
    let tcp = 0
    let udp = 0
    let external = 0
    for (const row of rows) {
      const proto = (row.protocol ?? "").toLowerCase()
      if (proto.startsWith("tcp")) tcp++
      else if (proto.startsWith("udp")) udp++
      if (!isLoopbackAddress(row.local)) external++
    }
    return { all: rows.length, tcp, udp, external }
  }, [kind, rows])

  const serviceCounts = useMemo(() => {
    if (kind !== "services") return { all: 0, running: 0, failed: 0, stopped: 0 }
    let running = 0
    let failed = 0
    let stopped = 0
    for (const row of rows) {
      const cat = getServiceCategory(row)
      if (cat === "running") running++
      else if (cat === "failed") failed++
      else stopped++
    }
    return { all: rows.length, running, failed, stopped }
  }, [kind, rows])

  const processedRows = useMemo(() => {
    let list = rows

    if (kind === "processes") {
      if (processFilter === "active") {
        list = list.filter(
          (row) => !isKernelThread(row.command) && (parseNum(row.cpu) > 0 || parseNum(row.memory) >= 0.1),
        )
      }
    } else if (kind === "ports") {
      if (portFilter === "tcp") {
        list = list.filter((row) => (row.protocol ?? "").toLowerCase().startsWith("tcp"))
      } else if (portFilter === "udp") {
        list = list.filter((row) => (row.protocol ?? "").toLowerCase().startsWith("udp"))
      } else if (portFilter === "external") {
        list = list.filter((row) => !isLoopbackAddress(row.local))
      }
    } else if (kind === "services") {
      if (serviceFilter !== "all") {
        list = list.filter((row) => getServiceCategory(row) === serviceFilter)
      }
    }

    if (needle) {
      list = list.filter((row) =>
        Object.values(row).some((value) => value.toLowerCase().includes(needle)),
      )
    }

    const sorted = list.slice()
    if (kind === "processes") {
      const factor = processSort.dir === "asc" ? 1 : -1
      sorted.sort((a, b) => {
        if (processSort.key === "pid") return (parseNum(a.pid) - parseNum(b.pid)) * factor
        if (processSort.key === "memory") {
          const diff = parseNum(a.memory) - parseNum(b.memory)
          if (diff !== 0) return diff * factor
          return (parseNum(a.cpu) - parseNum(b.cpu)) * factor
        }
        const diff = parseNum(a.cpu) - parseNum(b.cpu)
        if (diff !== 0) return diff * factor
        return (parseNum(a.memory) - parseNum(b.memory)) * factor
      })
    } else if (kind === "ports") {
      const factor = portSort.dir === "asc" ? 1 : -1
      sorted.sort((a, b) => {
        if (portSort.key === "process") {
          const nameA = parsePortProcessNames(a.process)[0] ?? a.process ?? ""
          const nameB = parsePortProcessNames(b.process)[0] ?? b.process ?? ""
          const cmp = nameA.localeCompare(nameB)
          if (cmp !== 0) return cmp * factor
        }
        const diff = parsePortNumber(a.local) - parsePortNumber(b.local)
        if (diff !== 0) return diff * factor
        return (a.local ?? "").localeCompare(b.local ?? "") * factor
      })
    } else if (kind === "services") {
      const weight = (row: Record<string, string>) => {
        const cat = getServiceCategory(row)
        if (cat === "failed") return 0
        if (cat === "running") return 1
        return 2
      }
      sorted.sort((a, b) => {
        const diff = weight(a) - weight(b)
        if (diff !== 0) return diff
        return (a.name ?? "").localeCompare(b.name ?? "")
      })
    }

    return sorted
  }, [kind, needle, portFilter, portSort, processFilter, processSort, rows, serviceFilter])

  const actionsDisabled = !canExecute || query.isError

  const sortArrow = (dir: SortDirection) =>
    dir === "desc" ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />

  const autoRefreshButton = live ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-pressed={autoRefreshPaused}
          aria-label={t(autoRefreshPaused ? "systemAutoRefreshResume" : "systemAutoRefreshPause")}
          className={cn(autoRefreshPaused && "text-amber-600 dark:text-amber-400")}
          onClick={() => setAutoRefreshPaused((prev) => !prev)}
        >
          {autoRefreshPaused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {t(autoRefreshPaused ? "systemAutoRefreshResume" : "systemAutoRefreshPause")}
      </TooltipContent>
    </Tooltip>
  ) : null

  return (
    <div ref={containerRef} className="flex min-h-0 flex-1 flex-col">
      <Tabs
        className="min-h-0 flex-1 gap-0"
        value={kind}
        onValueChange={(value) => {
          setKind(value as SystemInfoKind)
          setSearch("")
          setExpandedKey(null)
        }}
      >
        <ToolHeader
          title={t("systemTools")}
          target={sessionLabel}
          refreshing={refreshing || query.isFetching}
          dock={dock}
          extraActions={autoRefreshButton}
          refresh={
            live
              ? async () => {
                  setRefreshing(true)
                  try {
                    const result = await query.refetch({ cancelRefetch: false })
                    if (result.isError) toast.error(t("systemLoadFailed"))
                  } finally {
                    setRefreshing(false)
                  }
                }
              : undefined
          }
          tabs={
            <TabsList className="h-8 max-w-full shrink-0 justify-start overflow-x-auto rounded-lg bg-muted/50 p-0.5 [scrollbar-width:none]">
              {(Object.keys(KIND_ICONS) as SystemInfoKind[]).map((key) => {
                const Icon = KIND_ICONS[key]
                const count = countsByKind[key]
                return (
                  <TabsTrigger
                    key={key}
                    value={key}
                    className="h-7 shrink-0 gap-1 px-2 text-xs data-[state=active]:bg-background"
                  >
                    <Icon className="hidden size-3.5 @min-[22rem]/dock:block" />
                    <span>
                      {t(`systemTool_${key}`)}
                      {count !== undefined ? ` (${count})` : ""}
                    </span>
                  </TabsTrigger>
                )
              })}
            </TabsList>
          }
        />

        <TabsContent
          key={kind}
          value={kind}
          className="flex min-h-0 flex-1 flex-col motion-safe:animate-overlay-content-in"
        >
          {!connected ? (
            <p className="p-6 text-center text-xs text-muted-foreground">{t("systemDisconnected")}</p>
          ) : query.isPending ? (
            <PageLoading className="min-h-0 py-8" />
          ) : !query.data ? (
            <ListScroll role="alert" contentClassName="space-y-2 p-4 text-sm">
              <p className="text-destructive">{t("systemLoadFailed")}</p>
              <p className="text-muted-foreground">{t(`systemRequirement_${kind}`)}</p>
              <pre className="whitespace-pre-wrap break-all text-xs">{query.error?.message}</pre>
            </ListScroll>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              {/* Search + Filter / Sort bar */}
              <div className="shrink-0 space-y-1.5 border-b px-2 pb-2 pt-0.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    type="text"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={t(`systemSearch_${kind}`)}
                    aria-label={t(`systemSearch_${kind}`)}
                    className="h-7 pl-7 pr-7 text-xs md:text-xs"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch("")}
                      aria-label={t("systemClearSearch")}
                      className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <X className="size-3" />
                    </button>
                  )}
                </div>

                {/* Per-tab compact filter & sort strip */}
                <div className="flex flex-wrap items-center justify-between gap-1">
                  {kind === "processes" && (
                    <>
                      <div className="flex items-center gap-0.5">
                        {(
                          [
                            { key: "all", label: t("systemFilterAll"), count: processCounts.all },
                            { key: "active", label: t("systemProcessFilterActive"), count: processCounts.active },
                          ] as const
                        ).map((item) => (
                          <button
                            key={item.key}
                            type="button"
                            aria-pressed={processFilter === item.key}
                            onClick={() => setProcessFilter(item.key)}
                            className={cn(
                              "rounded-md px-2 py-0.5 text-[11px] tabular-nums transition-colors",
                              processFilter === item.key
                                ? "bg-muted font-medium text-foreground"
                                : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                            )}
                          >
                            {item.label} <span className="opacity-70">{item.count}</span>
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-0.5">
                        {(
                          [
                            { key: "cpu", label: "CPU" },
                            { key: "memory", label: t("systemSortMemory") },
                            { key: "pid", label: "PID" },
                          ] as const
                        ).map((item) => {
                          const active = processSort.key === item.key
                          return (
                            <button
                              key={item.key}
                              type="button"
                              aria-pressed={active}
                              onClick={() => toggleProcessSort(item.key)}
                              className={cn(
                                "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] transition-colors",
                                active
                                  ? "bg-muted font-medium text-foreground"
                                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                              )}
                            >
                              {item.label}
                              {active && sortArrow(processSort.dir)}
                            </button>
                          )
                        })}
                      </div>
                    </>
                  )}

                  {kind === "ports" && (
                    <>
                      <div className="flex flex-wrap items-center gap-0.5">
                        {(
                          [
                            { key: "all", label: t("systemFilterAll"), count: portCounts.all },
                            { key: "tcp", label: "TCP", count: portCounts.tcp },
                            { key: "udp", label: "UDP", count: portCounts.udp },
                            { key: "external", label: t("systemPortFilterExternal"), count: portCounts.external },
                          ] as const
                        ).map((item) => (
                          <button
                            key={item.key}
                            type="button"
                            aria-pressed={portFilter === item.key}
                            onClick={() => setPortFilter(item.key)}
                            className={cn(
                              "rounded-md px-2 py-0.5 text-[11px] tabular-nums transition-colors",
                              portFilter === item.key
                                ? "bg-muted font-medium text-foreground"
                                : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                            )}
                          >
                            {item.label} <span className="opacity-70">{item.count}</span>
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-0.5">
                        {(
                          [
                            { key: "port", label: t("systemTool_ports") },
                            { key: "process", label: t("systemColumn_process") },
                          ] as const
                        ).map((item) => {
                          const active = portSort.key === item.key
                          return (
                            <button
                              key={item.key}
                              type="button"
                              aria-pressed={active}
                              onClick={() => togglePortSort(item.key)}
                              className={cn(
                                "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] transition-colors",
                                active
                                  ? "bg-muted font-medium text-foreground"
                                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                              )}
                            >
                              {item.label}
                              {active && sortArrow(portSort.dir)}
                            </button>
                          )
                        })}
                      </div>
                    </>
                  )}

                  {kind === "services" && (
                    <div className="flex flex-wrap items-center gap-0.5">
                      {(
                        [
                          { key: "all", label: t("systemFilterAll"), count: serviceCounts.all },
                          { key: "running", label: t("systemServiceFilterRunning"), count: serviceCounts.running },
                          { key: "failed", label: t("systemServiceFilterFailed"), count: serviceCounts.failed },
                          { key: "stopped", label: t("systemServiceFilterStopped"), count: serviceCounts.stopped },
                        ] as const
                      ).map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          aria-pressed={serviceFilter === item.key}
                          onClick={() => setServiceFilter(item.key)}
                          className={cn(
                            "rounded-md px-2 py-0.5 text-[11px] tabular-nums transition-colors",
                            serviceFilter === item.key
                              ? "bg-muted font-medium text-foreground"
                              : item.key === "failed" && item.count > 0
                                ? "text-destructive hover:bg-destructive/10"
                                : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                          )}
                        >
                          {item.label} <span className="opacity-70">{item.count}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {autoRefreshPaused && (
                    <span className="ml-auto text-[10px] text-amber-600 dark:text-amber-400">
                      {t("systemAutoRefreshPausedBadge")}
                    </span>
                  )}
                </div>
              </div>

              {processedRows.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-1.5 p-8 text-center text-xs text-muted-foreground">
                  <span>{t("systemEmpty")}</span>
                  {(search || processFilter !== "all" || portFilter !== "all" || serviceFilter !== "all") && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 text-xs"
                      onClick={() => {
                        setSearch("")
                        setProcessFilter("all")
                        setPortFilter("all")
                        setServiceFilter("all")
                      }}
                    >
                      {t("systemResetFilters")}
                    </Button>
                  )}
                </div>
              ) : (
                <SystemToolsViewport
                  key={`${kind}-${isWide ? "wide" : "narrow"}`}
                  kind={kind}
                  isWide={isWide}
                  rows={processedRows}
                  actionsDisabled={actionsDisabled}
                  expandedKey={expandedKey}
                  onToggleExpand={handleToggleExpand}
                  processSort={processSort}
                  portSort={portSort}
                  onToggleProcessSort={toggleProcessSort}
                  onTogglePortSort={togglePortSort}
                  callbacks={rowCallbacks}
                />
              )}
            </div>
          )}

          {query.isError && query.data && (
            <p role="alert" className="shrink-0 px-3 py-1.5 text-xs text-negative">
              {t("systemLoadFailed")}
            </p>
          )}
          {query.data?.truncated && (
            <p className="shrink-0 px-3 py-1.5 text-xs text-muted-foreground">{t("systemTruncated")}</p>
          )}
        </TabsContent>
      </Tabs>
      {confirmDialog}
    </div>
  )
}
