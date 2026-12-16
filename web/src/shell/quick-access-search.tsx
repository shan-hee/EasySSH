import * as React from "react"
import { FolderOpen, Loader2, Search, Server as ServerIcon, SquareArrowOutUpRight } from "lucide-react"
import { useNavigate, useLocation } from "react-router-dom"
import { buildNavigationGroups } from "@easyssh/app/shell/navigation/navigation-registry"
import { useTranslation } from "react-i18next"

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@easyssh/app/components/ui/command"
import { serversApi, type Server } from "@easyssh/app/lib/api/servers"
import { cn } from "@easyssh/app/lib/utils"
import { isRouteAllowed } from "@easyssh/app/shell/navigation/route-policy"
import { useRuntime } from "@easyssh/app/shell/runtime/runtime-provider"

const SEARCH_DEBOUNCE_MS = 180

type QuickCommand = {
  label: string
  href: string
  icon: React.ComponentType<{ className?: string }>
}

function getServerLabel(server: Server) {
  return server.name?.trim() || getServerTarget(server)
}

function getServerTarget(server: Server) {
  const host = server.host.includes(":") && !server.host.startsWith("[") ? `[${server.host}]` : server.host
  return `${server.username}@${host}:${server.port}`
}

export function QuickAccessSearch() {
  const navigate = useNavigate()
  const { t } = useTranslation("dashboard")
  const { runtime } = useRuntime()
  const { t: tNav } = useTranslation("nav")
  const { t: tCommon } = useTranslation("common")
  const { pathname } = useLocation()
  const inTerminal = pathname.startsWith("/dashboard/terminal")
  const canSearchServers = Boolean(runtime && isRouteAllowed(runtime, "/dashboard/terminal"))
  const [attempt, setAttempt] = React.useState(0)
  const [failed, setFailed] = React.useState(false)
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [servers, setServers] = React.useState<Server[]>([])
  const [loading, setLoading] = React.useState(false)

  const visibleCommands = React.useMemo<QuickCommand[]>(() => {
    if (!runtime) return []
    const groups = buildNavigationGroups({ runtime, t: tNav })
    const commands = [...groups.workbench, ...groups.automation, ...groups.systemOrg].map(item => ({
      label: item.title, href: item.url, icon: item.icon ?? SquareArrowOutUpRight,
    }))
    if (canSearchServers && runtime.capabilities.sftp) {
      commands.splice(2, 0, { label: t("quickAccessCommandSftp"), href: "/dashboard/terminal?sftpPicker=1", icon: FolderOpen })
    }
    return commands
  }, [canSearchServers, runtime, t, tNav])

  React.useEffect(() => {
    if (inTerminal || open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey) ||
        event.isComposing || event.defaultPrevented || event.repeat || event.shiftKey || event.altKey) return
      if (event.target instanceof Element &&
        event.target.closest("input, textarea, select, [contenteditable], .xterm, [role=dialog], [role=menu], [role=textbox]")) return
      event.preventDefault()
      setOpen(true)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [inTerminal, open])

  React.useEffect(() => {
    if (!open || !canSearchServers) {
      return
    }

    let cancelled = false
    const timer = window.setTimeout(async () => {
      setLoading(true)
      setFailed(false)
      try {
        const response = await serversApi.list({
          page: 1,
          limit: 8,
          search: query.trim() || undefined,
        })
        if (!cancelled) {
          setServers(Array.isArray(response?.data) ? response.data : [])
        }
      } catch {
        if (!cancelled) {
          setFailed(true)
          setServers([])
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }, query.trim() ? SEARCH_DEBOUNCE_MS : 0)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, query, canSearchServers, attempt])

  const navigateTo = React.useCallback((href: string) => {
    setOpen(false)
    setQuery("")
    navigate(href)
  }, [navigate])

  const connectServer = React.useCallback((server: Server) => {
    navigateTo(`/dashboard/terminal?serverId=${encodeURIComponent(server.id)}`)
  }, [navigateTo])

  const handleOpenChange = React.useCallback((nextOpen: boolean) => {
    setOpen(nextOpen)
    if (!nextOpen) {
      setQuery("")
    }
  }, [])

  return (
    <>
      <button
        type="button"
        aria-label={t("quickAccessLabel")}
        title={t("quickAccessLabel")}
        aria-keyshortcuts={inTerminal ? undefined : "Control+k Meta+k"}
        onClick={() => handleOpenChange(true)}
        className={cn(
          "flex h-9 w-full items-center gap-2 rounded-md border border-input bg-background px-2 text-left text-sm text-muted-foreground outline-none transition-colors group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:border-transparent group-data-[collapsible=icon]:bg-transparent",
          "hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
        )}
      >
        <Search className="h-4 w-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate group-data-[collapsible=icon]:hidden">{t("quickAccessSearchPlaceholder")}</span>
        {!inTerminal && <kbd className="hidden text-xs md:inline group-data-[collapsible=icon]:hidden">Ctrl K</kbd>}
      </button>

      <CommandDialog dismissOnEscape open={open} onOpenChange={handleOpenChange} title={t("quickAccessLabel")}>
        <CommandInput
          autoFocus
          value={query}
          onValueChange={(value) => { setQuery(value); setServers([]); setFailed(false) }}
          placeholder={t("quickAccessSearchPlaceholder")}
        />
        <CommandList>
          {!failed && !loading && <CommandEmpty>{t("quickAccessSearchEmpty")}</CommandEmpty>}
          {failed && canSearchServers && (
            <div role="alert" className="flex items-center justify-between gap-2 border-b px-3 py-2 text-sm">
              {tCommon("loadingFailed")}
              <button type="button" className="font-medium underline" onClick={() => setAttempt(n => n + 1)}>{tCommon("retry")}</button>
            </div>
          )}

          {canSearchServers && <CommandGroup heading={t("quickAccessSearchServers")}>
            {servers.map((server) => (
              <CommandItem
                key={server.id}
                value={`${getServerLabel(server)} ${getServerTarget(server)} ${server.group ?? ""}`}
                onSelect={() => connectServer(server)}
                className="gap-2"
              >
                <ServerIcon className="h-4 w-4 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{getServerLabel(server)}</span>
                  <span className="block truncate text-xs text-muted-foreground">{getServerTarget(server)}</span>
                </span>
              </CommandItem>
            ))}
            {loading && servers.length === 0 ? (
              <div className="flex items-center gap-2 px-2 py-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{t("quickAccessSearchLoading")}</span>
              </div>
            ) : null}
          </CommandGroup>}

          <CommandGroup heading={t("quickAccessSearchCommands")}>
            {visibleCommands.map((item) => {
              const Icon = item.icon
              return (
                <CommandItem
                  key={item.href}
                  value={`${item.label} ${item.href}`}
                  onSelect={() => navigateTo(item.href)}
                  className="gap-2"
                >
                  <Icon className="h-4 w-4 text-muted-foreground" />
                  <span className="truncate">{item.label}</span>
                </CommandItem>
              )
            })}
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </>
  )
}
