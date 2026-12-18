import { startTransition } from "react"
import { ArrowDown, ArrowUp } from "lucide-react"
import { Checkbox } from "@/components/ui/checkbox"
import { TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useWorkspaceSftpTranslator } from "@/components/ssh-workspace/use-workspace-translator"
import { cn } from "@/lib/utils"

import type { SftpFileSortKey, SftpFileSortOrder } from "./use-sftp-file-browser-controller"

export interface SftpFileTableHeaderProps {
  multi: boolean
  selectedCount: number
  total: number
  onSelectAll: () => void
  sortBy: SftpFileSortKey
  sortOrder: SftpFileSortOrder
  onSort: (key: SftpFileSortKey) => void
}

export function SftpFileTableHeader({ multi, selectedCount, total, onSelectAll, sortBy, sortOrder, onSort }: SftpFileTableHeaderProps) {
  const t = useWorkspaceSftpTranslator()
  const Direction = sortOrder === "asc" ? ArrowUp : ArrowDown
  const column = (key: SftpFileSortKey, label: string, size?: string) => (
    <TableHead scope="col" className={size} aria-sort={sortBy !== key ? "none" : sortOrder === "asc" ? "ascending" : "descending"}>
      <div className="flex h-full items-center gap-2">
        {key === "name" && multi && (
          <Checkbox aria-label={t("selectAll")} disabled={!total} className="shrink-0 pointer-coarse:size-5"
            checked={selectedCount > 0 && (selectedCount === total || "indeterminate")}
            onCheckedChange={onSelectAll} />
        )}
        <button type="button" className={cn("flex h-full min-w-0 flex-1 items-center gap-1.5 rounded text-xs hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring", key === "size" && "justify-end", sortBy === key && "text-foreground")}
          onClick={() => startTransition(() => onSort(key))}>
          {key === "size" && <Direction aria-hidden className={cn("size-3 shrink-0", sortBy !== key && "invisible")} />}
          <span className="truncate">{label}</span>
          {key !== "size" && <Direction aria-hidden className={cn("size-3 shrink-0", sortBy !== key && "invisible")} />}
        </button>
      </div>
    </TableHead>
  )

  return (
    <TableHeader className="sticky top-0 z-20 bg-table-header" onMouseDown={event => event.stopPropagation()}>
      <TableRow className="hover:bg-transparent">
        {column("name", t("columnName"))}
        {column("size", t("columnSize"), "w-28")}
        {column("modified", t("columnModified"), "w-44")}
        <TableHead scope="col" className="w-32">{t("columnPermissions")}</TableHead>
        <TableHead scope="col" className="w-14 text-right"><span className="sr-only">{t("columnActions")}</span></TableHead>
      </TableRow>
    </TableHeader>
  )
}
