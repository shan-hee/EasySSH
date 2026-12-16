import * as React from "react"
import { FolderOpen, Loader2, Search, SquareArrowOutUpRight } from "lucide-react"
import { useNavigate, useLocation } from "react-router-dom"
import { buildNavigationGroups } from "@easyssh/app/shell/navigation/navigation-registry"
import { useTranslation } from "react-i18next"

import {
  CommandDialog,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@easyssh/app/components/ui/command"
import { serversApi, type Server } from "@easyssh/app/lib/api/servers"
import { getServerIdentity } from "@easyssh/app/lib/server-utils"
import { ServerSystemIcon } from "@easyssh/app/components/servers/server-system-icon"
import { Button } from "@easyssh/app/components/ui/button"
import { cn } from "@easyssh/app/lib/utils"
import { isRouteAllowed } from "@easyssh/app/shell/navigation/route-policy"
import { useRuntime } from "@easyssh/app/shell/runtime/runtime-provider"

const SEARCH_DEBOUNCE_MS = 180

type QuickCommand = {
  label: string
  href: string
  icon: React.ComponentType<{ className?: string }>
}

type ServerSearchState = { request: string; items: Server[]; failed: boolean }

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
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [selectedValue, setSelectedValue] = React.useState("")
  const [results, setResults] = React.useState<ServerSearchState | null>(null)
  const search = query.trim()
  const request = attempt + ":" + search
  const current = open && canSearchServers && results?.request === request ? results : null
  const loading = open && canSearchServers && current === null
  const failed = current?.failed === true
  const servers = React.useMemo(() => current?.items ?? [], [current])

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
      try {
        const limit = search ? 8 : 3
        const response = await serversApi.list({ page: 1, limit, search: search || undefined })
        if (!cancelled) setResults({ request, items: Array.isArray(response?.data) ? response.data : [], failed: false })
      } catch {
        if (!cancelled) setResults({ request, items: [], failed: true })
      }
    }, search ? SEARCH_DEBOUNCE_MS : 0)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, search, canSearchServers, request])

  const navigateTo = React.useCallback((href: string) => {
    setOpen(false)
    setQuery("")
    setResults(null)
    navigate(href)
  }, [navigate])

  const connectServer = React.useCallback((server: Server) => {
    navigateTo(`/dashboard/terminal?serverId=${encodeURIComponent(server.id)}`)
  }, [navigateTo])

  React.useEffect(() => {
    if (!open) return
    if (servers.length > 0) {
      const first = servers[0]
      const { label, address } = getServerIdentity(first)
      setSelectedValue([label, address, first.group ?? "", first.id].join(" "))
    } else if (visibleCommands.length > 0) {
      setSelectedValue(`${visibleCommands[0].label} ${visibleCommands[0].href}`)
    }
  }, [open, servers, visibleCommands])

  const handleOpenChange = React.useCallback((nextOpen: boolean) => {
    setOpen(nextOpen)
    if (!nextOpen) {
      setQuery("")
      setSelectedValue("")
      setResults(null)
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
          "flex h-9 w-full items-center gap-2 rounded-md border border-border/80 bg-background/80 px-2.5 text-left text-sm text-muted-foreground outline-none transition-colors pointer-coarse:min-h-10 group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:border-transparent group-data-[collapsible=icon]:bg-transparent group-data-[collapsible=icon]:px-0",
          "hover:border-input hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        )}
      >
        <Search className="h-4 w-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-[13px] group-data-[collapsible=icon]:hidden">{t("quickAccessSearchPlaceholder")}</span>
        {!inTerminal && (
          <kbd className="hidden rounded border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium leading-none font-sans tabular-nums text-muted-foreground md:inline group-data-[collapsible=icon]:hidden">
            Ctrl K
          </kbd>
        )}
      </button>

      <CommandDialog
        dismissOnEscape
        open={open}
        onOpenChange={handleOpenChange}
        title={t("quickAccessLabel")}
        value={selectedValue}
        onValueChange={setSelectedValue}
      >
        <CommandInput
          value={query}
          onValueChange={setQuery}
          aria-label={t("quickAccessSearchPlaceholder")}
          placeholder={t("quickAccessSearchPlaceholder")}
        />
        <CommandList className="max-h-[400px]">
          {!failed && !loading && <CommandEmpty>{t("quickAccessSearchEmpty")}</CommandEmpty>}
          {failed && (
            <div role="alert" className="flex items-center justify-between gap-2 border-b border-divider px-3 py-2 text-sm">
              <span>{tCommon("loadingFailed")}</span>
              <Button variant="outline" size="sm" onClick={() => setAttempt(n => n + 1)}>{tCommon("retry")}</Button>
            </div>
          )}

          {loading && <p role="status" className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />{t("quickAccessSearchLoading")}
          </p>}
          {servers.length > 0 && <CommandGroup heading={t("quickAccessSearchServers")}>
            {servers.map((server) => {
              const { label, address, hasDistinctName } = getServerIdentity(server)
              return (
                <CommandItem key={server.id} value={[label, address, server.group ?? "", server.id].join(" ")}
                  keywords={server.tags} onSelect={() => connectServer(server)} className="gap-2.5">
                  <ServerSystemIcon server={server} size={18} />
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate", !hasDistinctName && "font-mono text-xs")} title={label}>{label}</span>
                    {hasDistinctName && <span className="block truncate font-mono text-xs text-muted-foreground" title={address}>{address}</span>}
                  </span>
                </CommandItem>
              )
            })}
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
        <CommandFooter />
      </CommandDialog>
    </>
  )
}
