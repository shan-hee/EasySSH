import { useCallback, useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ServerSystemIcon } from "@/components/servers/server-system-icon"
import { readSftpConnectionHistory } from "@/lib/sftp-connection-history"
import { useTranslation } from "react-i18next"

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import type { Server, ServerListResponse } from "@/lib/server-types"
import { formatHostPort, getServerDisplayName } from "@/lib/server-utils"
import { readCatalog } from "@/lib/paged-catalog"

const SFTP_SERVER_SEARCH_DEBOUNCE_MS = 180

export interface SftpServerPickerApi {
  list: (params?: {
    page?: number
    limit?: number
    group?: string
    search?: string
  }) => Promise<ServerListResponse | Server[]>
}

export interface SftpServerPickerDialogProps {
  open: boolean
  ready: boolean
  serverApi: SftpServerPickerApi
  onOpenChange: (open: boolean) => void
  onSelect: (server: Server, initialPath: string) => boolean
  currentServerId?: string
  openedServerIds?: string[]
}

const getServerTarget = (server: Server) => (
  `${server.username}@${formatHostPort(server.host, server.port)}`
)

export function SftpServerPickerDialog({
  open,
  ready,
  serverApi,
  onOpenChange,
  onSelect,
  currentServerId,
  openedServerIds = [],
}: SftpServerPickerDialogProps) {
  const { t } = useTranslation("terminal")
  const [query, setQuery] = useState("")
  const [servers, setServers] = useState<Server[]>([])
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const [history, setHistory] = useState(readSftpConnectionHistory)
  const [directoryMode, setDirectoryMode] = useState("last")
  const [customPath, setCustomPath] = useState("/")
  useEffect(() => { if (open) setHistory(readSftpConnectionHistory()) }, [open])
  const orderedServers = useMemo(() => [...servers].sort((a, b) => {
    const rank = (id: string) => id === currentServerId ? -1 : history.findIndex(item => item.serverId === id)
    const aRank = rank(String(a.id)), bRank = rank(String(b.id))
    if (String(a.id) === currentServerId) return -1
    if (String(b.id) === currentServerId) return 1
    return (aRank < 0 ? Infinity : aRank) - (bRank < 0 ? Infinity : bRank)
  }), [servers, currentServerId, history])

  useEffect(() => {
    if (!open || !ready) {
      return
    }

    setLoading(true)
    setFailed(false)
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const catalog = await readCatalog<Server>(async page => {
          const response = await serverApi.list({ page, limit: 100, search: query.trim() || undefined })
          return Array.isArray(response) ? { data: response, total: response.length } : response
        }, controller.signal)
        if (!controller.signal.aborted) setServers(catalog)
      } catch {
        if (!controller.signal.aborted) {
          setServers([])
          setFailed(true)
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }, query.trim() ? SFTP_SERVER_SEARCH_DEBOUNCE_MS : 0)

    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [open, query, ready, serverApi, retry])

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    onOpenChange(nextOpen)
    if (!nextOpen) {
      setQuery("")
      setServers([])
      setLoading(false)
    }
  }, [onOpenChange])

  const handleSelect = useCallback((server: Server) => {
    const initialPath = directoryMode === "home" ? "~" : directoryMode === "custom" ? customPath.trim() : history.find(item => item.serverId === String(server.id))?.path ?? "~"
    if (!initialPath.startsWith("/") && initialPath !== "~") return
    if (onSelect(server, initialPath)) {
      handleOpenChange(false)
    }
  }, [handleOpenChange, onSelect, customPath, directoryMode, history])

  return (
    <CommandDialog open={open} onOpenChange={handleOpenChange} title={t("sftpPickerTitle")} dismissOnEscape showTitle shouldFilter={false}>
      <CommandInput
        autoFocus
        aria-label={t("sftpPickerPlaceholder")}
        value={query}
        onValueChange={setQuery}
        placeholder={t("sftpPickerPlaceholder")}
      />
      <div className="flex flex-wrap items-center gap-2 border-b border-divider px-4 py-2 text-xs">
        <label htmlFor="sftp-start-directory" className="text-muted-foreground">{t("sftpStartDirectory")}</label>
        <Select value={directoryMode} onValueChange={setDirectoryMode}>
          <SelectTrigger
            id="sftp-start-directory"
            className="h-8 w-auto min-w-28 bg-popover text-xs"
            onKeyDown={event => { if (event.key !== "Escape") event.stopPropagation() }}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent onKeyDown={event => event.stopPropagation()}>
            <SelectItem value="last">{t("sftpLastDirectory")}</SelectItem>
            <SelectItem value="home">{t("sftpHomeDirectory")}</SelectItem>
            <SelectItem value="custom">{t("sftpCustomDirectory")}</SelectItem>
          </SelectContent>
        </Select>
        {directoryMode === "custom" && <Input id="sftp-custom-path" name="sftpCustomPath" aria-label={t("sftpCustomDirectory")} onKeyDown={event => { if (event.key !== "Escape") event.stopPropagation() }} autoComplete="off" spellCheck={false} className="h-8 min-w-36 flex-1 font-mono" value={customPath} onChange={event => setCustomPath(event.target.value)} />}
        {directoryMode === "custom" && !customPath.trim().startsWith("/") && <span role="alert" className="text-negative">{t("sftpAbsolutePathRequired")}</span>}
      </div>
      {failed && <div role="alert" className="flex items-center justify-between gap-2 p-4 text-sm"><span>{t("sftpPickerFailed")}</span><Button variant="outline" size="sm" onClick={() => setRetry(value => value + 1)}>{t("sftpPickerRetry")}</Button></div>}
      <CommandList label={t("sftpPickerServers")} aria-busy={loading}>
        {loading && <div role="status" className="px-4 py-2 text-sm text-muted-foreground">{t("sftpPickerLoading")}</div>}
        {!failed && !loading && <CommandEmpty>{t("sftpPickerEmpty")}</CommandEmpty>}

        <CommandGroup heading={t("sftpPickerServers")}>
          {orderedServers.map((server) => (
            <CommandItem
              key={server.id}
              value={server.id}
              disabled={!ready || loading || (directoryMode === "custom" && !customPath.trim().startsWith("/"))}
              onSelect={() => handleSelect(server)}
              className="gap-2.5"
            >
              <ServerSystemIcon server={server} size={18} />
              <span className="min-w-0 flex-1">
                <span className="block truncate" title={getServerDisplayName(server)}>{getServerDisplayName(server)}</span>
                <span className="block truncate font-mono text-xs text-muted-foreground">
                  {getServerTarget(server)}{server.group ? ` · ${server.group}` : ""}
                </span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{String(server.id) === currentServerId ? t("sftpCurrentServer") : openedServerIds.includes(String(server.id)) ? t("sftpAlreadyOpen") : history.some(item => item.serverId === String(server.id)) ? t("sftpRecentlyUsed") : ""}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
      <div className="hidden shrink-0 items-center gap-4 bg-muted/30 px-4 py-2 text-xs text-muted-foreground pointer-fine:flex">
        <span><kbd>↑↓</kbd> {t("sftpSelectHint")}</span>
        <span><kbd>Enter</kbd> {t("sftpOpenHint")}</span>
        <span><kbd>Esc</kbd> {t("common:close")}</span>
      </div>
    </CommandDialog>
  )
}
