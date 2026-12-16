import type { Column, ColumnDef } from "@tanstack/react-table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { ArrowUpDown, ArrowUp, ArrowDown, Edit, Play, Trash2 } from "lucide-react"
import { type Script } from "@/lib/api"
import { formatTimestamp } from "@/components/ui/data-table"
import type { DataTableColumnMeta } from "@/components/ui/column-meta"

interface Handlers {
  locale: string
  onExecute: (script: Script) => void
  onEdit: (script: Script) => void
  onDelete: (script: Script) => void
  t: (key: string) => string
}

function SortableHeader<TValue>({
  column,
  label,
}: {
  column: Column<Script, TValue>
  label: string
}) {
  const Icon = column.getIsSorted() === "asc"
    ? ArrowUp
    : column.getIsSorted() === "desc"
      ? ArrowDown
      : ArrowUpDown

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
      className="-mx-1 h-7 gap-1 px-1 text-xs font-medium"
    >
      <span>{label}</span>
      <Icon className="size-3.5 text-muted-foreground" />
    </Button>
  )
}

export function createScriptColumns({
  locale,
  onExecute,
  onEdit,
  onDelete,
  t,
}: Handlers): ColumnDef<Script>[] {
  const meta = (m: DataTableColumnMeta): DataTableColumnMeta => m

  const columns: ColumnDef<Script>[] = [
    {
      id: "select",
      size: 44,
      minSize: 44,
      maxSize: 44,
      meta: meta({ align: "center" }),
      header: ({ table }) => (
        <Checkbox
          checked={
            table.getIsAllPageRowsSelected() ||
            (table.getIsSomePageRowsSelected() && "indeterminate")
          }
          onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
          aria-label={t("selectPage")}
        />
      ),
      cell: ({ row }) => (
        <Checkbox
          checked={row.getIsSelected()}
          onClick={(event) => event.stopPropagation()}
          onCheckedChange={(value) => row.toggleSelected(!!value)}
          aria-label={t("selectScript") + ": " + row.original.name}
        />
      ),
      enableSorting: false,
      enableHiding: false,
    },
    {
      id: "name",
      accessorKey: "name",
      size: 248,
      minSize: 196,
      enableHiding: false,
      meta: meta({ align: "left" }),
      header: ({ column }) => <SortableHeader column={column} label={t("colName")} />,
      cell: ({ row, table }) => {
        const script = row.original
        const showSummary = script.description && !table.getVisibleLeafColumns().some(column => column.id === "description")
        return (
          <div className="min-w-0">
            <div title={script.name} className="truncate font-medium">{script.name}</div>
            {showSummary && <div title={script.description} className="truncate text-xs text-muted-foreground">{script.description}</div>}
          </div>
        )
      },
    },
    {
      id: "description",
      accessorKey: "description",
      size: 260,
      minSize: 220,
      meta: meta({ align: "left" }),
      header: t("colDescription"),
      cell: ({ row }) => (
        <span className="line-clamp-2 max-w-[240px] text-xs text-muted-foreground">
          {row.original.description || "-"}
        </span>
      ),
      enableSorting: false,
    },
    {
      id: "content",
      accessorKey: "content",
      size: 340,
      minSize: 280,
      meta: meta({ align: "left" }),
      header: t("colContent"),
      cell: ({ row }) => (
        <div className="min-w-0">
          <pre className="line-clamp-2 whitespace-pre-wrap break-all font-mono text-xs text-muted-foreground">
            {row.original.content}
          </pre>
        </div>
      ),
      enableSorting: false,
    },
    {
      id: "tags",
      accessorKey: "tags",
      size: 170,
      minSize: 140,
      meta: meta({ align: "left" }),
      header: t("colTags"),
      cell: ({ row }) => {
        const tags = row.original.tags || []
        return (
          <div className="flex w-full min-w-0 gap-1" title={tags.join(", ")}>
            {tags.length === 0 ? (
              <span className="text-sm text-muted-foreground">-</span>
            ) : (
              <>
                {tags.slice(0, 2).map((tag) => (
                  <Badge key={tag} variant="secondary" className="min-w-0 shrink text-xs">
                    <span className="truncate">{tag}</span>
                  </Badge>
                ))}
                {tags.length > 2 && (
                  <Badge variant="outline" className="text-xs text-muted-foreground">
                    +{tags.length - 2}
                  </Badge>
                )}
              </>
            )}
          </div>
        )
      },
    },
    {
      id: "author",
      accessorKey: "author",
      size: 128,
      minSize: 100,
      meta: meta({ align: "left" }),
      header: ({ column }) => <SortableHeader column={column} label={t("colAuthor")} />,
      cell: ({ row }) => (
        <span className="block truncate text-sm text-muted-foreground">{row.original.author || "-"}</span>
      ),
    },
    {
      id: "updated_at",
      accessorKey: "updated_at",
      size: 170,
      minSize: 150,
      meta: meta({ align: "left" }),
      header: ({ column }) => <SortableHeader column={column} label={t("colUpdatedAt")} />,
      cell: ({ row }) => {
        const ts = row.original.updated_at
        const { date, time } = formatTimestamp(ts, locale)
        return (
          <div className="whitespace-nowrap tabular-nums text-muted-foreground">
            <div>{date}</div>
            <div className="text-xs">{time}</div>
          </div>
        )
      },
    },
    {
      id: "executions",
      accessorKey: "executions",
      size: 110,
      minSize: 110,
      meta: meta({ align: "center" }),
      header: ({ column }) => <SortableHeader column={column} label={t("colExecutions")} />,
      cell: ({ row }) => {
        const count = row.original.executions?.toLocaleString(locale) ?? "—"
        return <span title={count} className="block truncate tabular-nums">{count}</span>
      },
    },
    {
      id: "actions",
      meta: meta({ sticky: "right" }),
      size: 132,
      minSize: 120,
      header: () => t("colActions"),
      cell: ({ row }) => {
        const script = row.original
        return (
          <div className="flex w-full items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0"
              title={t("actionExecuteTitle")}
              aria-label={t("actionExecuteTitle")}
              onClick={(event) => {
                event.stopPropagation()
                onExecute(script)
              }}
            >
              <Play className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0"
              title={t("actionEdit")}
              aria-label={t("actionEdit")}
              onClick={(event) => {
                event.stopPropagation()
                onEdit(script)
              }}
            >
              <Edit className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0 text-destructive hover:text-destructive"
              title={t("actionDelete")}
              aria-label={t("actionDelete")}
              onClick={(event) => {
                event.stopPropagation()
                onDelete(script)
              }}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        )
      },
      enableSorting: false,
    },
  ]

  return columns
}
