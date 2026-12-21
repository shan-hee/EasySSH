import { startTransition, useId } from "react"
import { motion, useReducedMotion } from "motion/react"
import { motionTransitions } from "@/lib/motion"
import { ArrowDown, ArrowUp, ArrowUpDown, Eye, EyeOff, FilePlus2, FolderPlus, FolderUp, LayoutGrid, List, Plus, RefreshCw, Search, Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { ColumnVisibility } from "@/components/ui/column-visibility"
import { MultiSelectToggle, type useTablePreferences } from "@/components/ui/table-selection"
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
  preferences: ReturnType<typeof useTablePreferences>
  busy: boolean
  onRefresh: () => void
  onClearSelection: () => void
  onCreateFolder: () => void
  onCreateFile: () => void
  onUpload: () => void
  onUploadFolder: () => void
}

export function SftpFileToolbar({
  viewMode, onViewModeChange, sortBy, sortOrder, onSort, searchTerm, onSearchTermChange, showHidden, onToggleHidden,
  preferences, busy, onRefresh, onClearSelection,
  onCreateFolder, onCreateFile, onUpload, onUploadFolder,
}: SftpFileToolbarProps) {
  const t = useWorkspaceSftpTranslator()
  const can = useWorkspaceAction()
  const viewId = useId()
  const reducedMotion = useReducedMotion()
  const Direction = sortOrder === "asc" ? ArrowUp : ArrowDown
  const fields = { name: t("columnName"), size: t("columnSize"), modified: t("columnModified") }
  const sortLabel = t("sortFiles", { field: fields[sortBy], order: t(sortOrder === "asc" ? "ascending" : "descending") })
  const hiddenLabel = t(showHidden ? "toggleHiddenOn" : "toggleHiddenOff")
  const { multi, setMulti, columns, setColumns } = preferences
  const optionalColumns = { size: fields.size, modified: fields.modified, permissions: t("columnPermissions") }

  return (
    <div data-sftp-toolbar="files" className="@container/actions flex shrink-0 flex-wrap items-center gap-1 px-2 py-1.5 [&_button]:pointer-coarse:min-h-9 [&_button]:pointer-coarse:min-w-9">
      <div className="flex shrink-0 items-center gap-0.5">
        {(["grid", "list"] as const).map(mode => {
          const label = t(mode === "grid" ? "viewGridTooltip" : "viewListTooltip")
          const active = viewMode === mode
          return (
            <Button key={mode} variant="ghost" size="icon-sm" className="relative isolate text-muted-foreground aria-pressed:text-foreground"
              onClick={() => startTransition(() => onViewModeChange(mode))} title={label} aria-label={label} aria-pressed={active}>
              {active && <motion.span aria-hidden layoutId={reducedMotion ? undefined : viewId}
                transition={motionTransitions.layout} className="absolute inset-0 -z-10 rounded-md bg-surface-selected" />}
              {mode === "grid" ? <LayoutGrid /> : <List />}
            </Button>
          )
        })}
      </div>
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
          <Button variant="ghost" size="icon-sm" className={viewMode === "list" && columns.size !== false && columns.modified !== false ? "@xl/actions:hidden" : undefined}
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
      <MultiSelectToggle compact active={multi} disabled={busy}
        onToggle={() => { onClearSelection(); setMulti(!multi) }} />
      {viewMode === "list" && (
        <ColumnVisibility compact onReset={() => setColumns({})}
          columns={Object.entries(optionalColumns).map(([id, label]) => ({
            id, label, visible: columns[id] !== false,
            onToggle: () => setColumns(current => ({ ...current, [id]: current[id] === false })),
          }))} />
      )}
    </div>
  )
}
