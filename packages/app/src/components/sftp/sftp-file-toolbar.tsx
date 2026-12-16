import { startTransition } from "react"
import { ArrowDown, ArrowUp, ArrowUpDown, CheckCheck, Download, Eye, EyeOff, FilePlus2, FolderPlus, FolderUp, LayoutGrid, List, Plus, RefreshCw, Search, Trash2, Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { useWorkspaceSftpTranslator } from "@/components/ssh-workspace/use-workspace-translator"
import type { SftpFileSortKey, SftpFileSortOrder } from "./use-sftp-file-browser-controller"
import { useWorkspaceAction } from "@/components/ssh-workspace/use-workspace-action"

export interface SftpFileToolbarProps {
  viewMode: "grid" | "list"
  sortBy: SftpFileSortKey
  sortOrder: SftpFileSortOrder
  onSort: (key: SftpFileSortKey) => void
  onViewModeChange: (mode: "grid" | "list") => void
  searchTerm: string
  onSearchTermChange: (value: string) => void
  showHidden: boolean
  onToggleHidden: () => void
  selectedCount: number
  visibleCount: number
  busy: boolean
  onRefresh: () => void
  onSelectAll: () => void
  onClearSelection: () => void
  onDownload: () => void
  onDelete: () => void
  onCreateFolder: () => void
  onCreateFile: () => void
  onUpload: () => void
  onUploadFolder: () => void
}

export function SftpFileToolbar({
  viewMode, onViewModeChange, sortBy, sortOrder, onSort, searchTerm, onSearchTermChange, showHidden, onToggleHidden,
  selectedCount, visibleCount, busy, onRefresh, onSelectAll, onClearSelection, onDownload, onDelete,
  onCreateFolder, onCreateFile, onUpload, onUploadFolder,
}: SftpFileToolbarProps) {
  const t = useWorkspaceSftpTranslator()
  const can = useWorkspaceAction()
  const Direction = sortOrder === "asc" ? ArrowUp : ArrowDown
  const fields = { name: t("columnName"), size: t("columnSize"), modified: t("columnModified") }
  const sortLabel = t("sortFiles", { field: fields[sortBy], order: t(sortOrder === "asc" ? "ascending" : "descending") })
  const hiddenLabel = t(showHidden ? "toggleHiddenOn" : "toggleHiddenOff")
  const downloadLabel = t("downloadSelection", { count: selectedCount })
  const deleteLabel = t("actionDeleteMulti", { count: selectedCount })

  return (
    <div data-sftp-toolbar="files" className="@container/actions flex shrink-0 flex-wrap items-center gap-1 border-b px-2 py-1.5 [&_button]:pointer-coarse:min-h-9 [&_button]:pointer-coarse:min-w-9">
      {(["grid", "list"] as const).map(mode => {
        const label = t(mode === "grid" ? "viewGridTooltip" : "viewListTooltip")
        return <Button key={mode} variant="ghost" size="icon-sm" className={viewMode === mode ? "bg-accent" : "text-muted-foreground"}
          onClick={() => startTransition(() => onViewModeChange(mode))} title={label} aria-label={label} aria-pressed={viewMode === mode}>
          {mode === "grid" ? <LayoutGrid /> : <List />}
        </Button>
      })}
      <div className="relative mx-1 min-w-24 max-w-sm flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input data-sftp-glass-control="search" aria-label={t("searchPlaceholder")} placeholder={t("searchPlaceholder")}
          className="h-8 border-0 bg-muted px-7 text-sm" value={searchTerm}
          onChange={event => onSearchTermChange(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing && event.keyCode !== 229 && searchTerm) {
              event.preventDefault()
              event.stopPropagation()
              onSearchTermChange("")
            }
          }} />
        {searchTerm && <Button size="icon-sm" variant="ghost" className="absolute top-1/2 right-0 -translate-y-1/2"
          aria-label={t("clearSearch")} onClick={() => onSearchTermChange("")}><X /></Button>}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" className={viewMode === "list" ? "@xl/actions:hidden" : undefined}
            title={sortLabel} aria-label={sortLabel}><ArrowUpDown /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-40">
          {(["name", "size", "modified"] as const).map(field => (
            <DropdownMenuItem key={field} onSelect={() => startTransition(() => onSort(field))}>
              {fields[field]}
              {sortBy === field && <><span className="sr-only">{sortLabel}</span><Direction className="ml-auto" /></>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button variant="ghost" size="icon-sm" className={showHidden ? "bg-accent" : "text-muted-foreground"}
        onClick={() => startTransition(onToggleHidden)} title={hiddenLabel} aria-label={hiddenLabel} aria-pressed={showHidden}>
        {showHidden ? <Eye /> : <EyeOff />}
      </Button>
      <Button variant="ghost" size="icon-sm" disabled={busy} onClick={onRefresh} title={t("contextRefresh")} aria-label={t("contextRefresh")}><RefreshCw /></Button>
      {(can("files.write") || can("files.upload")) && <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" disabled={busy} title={t("fileNewMenu")} aria-label={t("fileNewMenu")}><Plus /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {can("files.write") && <>
            <DropdownMenuItem onSelect={onCreateFolder}><FolderPlus />{t("contextNewFolder")}</DropdownMenuItem>
            <DropdownMenuItem onSelect={onCreateFile}><FilePlus2 />{t("contextNewFile")}</DropdownMenuItem>
          </>}
          {can("files.upload") && <DropdownMenuItem onSelect={onUpload}><Upload />{t("contextUploadFile")}</DropdownMenuItem>}
          {can("files.upload") && can("files.write") && <DropdownMenuItem onSelect={onUploadFolder}><FolderUp />{t("contextUploadFolder")}</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>}
      {selectedCount > 0 && (
        <div role="group" aria-label={t("selectedCount", { count: selectedCount })} className="ml-auto flex min-w-0 flex-wrap items-center gap-1 text-xs">
          <span role="status" className="px-1 tabular-nums">{t("selectedCount", { count: selectedCount })}</span>
          {visibleCount > selectedCount && <Button size="icon-sm" variant="ghost" disabled={busy} title={t("selectAll")} aria-label={t("selectAll")} onClick={onSelectAll}><CheckCheck /></Button>}
          {can("files.download") && <Button size="icon-sm" variant="ghost" disabled={busy} title={downloadLabel} aria-label={downloadLabel} onClick={onDownload}><Download /></Button>}
          {can("files.delete") && <Button size="icon-sm" variant="ghost" disabled={busy} className="text-negative" title={deleteLabel} aria-label={deleteLabel} onClick={onDelete}><Trash2 /></Button>}
          <Button size="icon-sm" variant="ghost" title={t("clearSelection")} aria-label={t("clearSelection")} onClick={onClearSelection}><X /></Button>
        </div>
      )}
    </div>
  )
}
