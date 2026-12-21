import type { Table } from "@tanstack/react-table"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Button } from "@/components/ui/button"
import { Settings2 } from "lucide-react"
import { useTranslation } from "react-i18next"

interface ColumnVisibilityProps {
  compact?: boolean
  onReset: () => void
  columns: Array<{
    id: string
    label: string
    visible: boolean
    onToggle: () => void
  }>
}

export function TableColumnVisibility<T>({ table, labels }: {
  table: Table<T>
  labels: Record<string, string>
}) {
  const columns = table.getAllLeafColumns().flatMap(column => {
    const label = labels[column.id]
    if (!label || !column.getCanHide()) return []
    return [{
      id: column.id,
      label,
      visible: column.getIsVisible(),
      onToggle: () => {
        if (column.getIsVisible() && column.getIsSorted()) column.clearSorting()
        column.toggleVisibility()
      },
    }]
  })
  return <ColumnVisibility columns={columns} onReset={() => table.resetColumnVisibility()} />
}

export function ColumnVisibility({ columns, onReset, compact }: ColumnVisibilityProps) {
  const { t: tCommon } = useTranslation("common")

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={compact ? "ghost" : "outline"} size={compact ? "icon-sm" : "sm"} className="h-8"
          title={tCommon("tableColumns")} aria-label={tCommon("tableColumns")}>
          <Settings2 className="h-4 w-4" />
          {!compact && tCommon("tableColumns")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuLabel>{tCommon("tableColumnsLabel")}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {columns.map((column) => (
          <DropdownMenuCheckboxItem
            key={column.id}
            onSelect={(event) => event.preventDefault()}
            checked={column.visible}
            onCheckedChange={column.onToggle}
          >
            {column.label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onReset}>{tCommon("tableResetColumns")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
