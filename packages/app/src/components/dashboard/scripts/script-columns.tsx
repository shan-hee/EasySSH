import type { Column, ColumnDef } from "@tanstack/react-table"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { ArrowUpDown, ArrowUp, ArrowDown, Edit, LoaderCircle, Play, Trash2 } from "lucide-react"
import { type Script } from "@/lib/api"
import { formatTimestamp } from "@/components/ui/data-table"
import type { DataTableColumnMeta } from "@/components/ui/column-meta"

interface Handlers {
  locale: string
  deletingId: string | null
  onExecute: (script: Script) => void
  onEdit: (script: Script) => void
  onDelete: (script: Script) => void
  t: (key: string) => string
}

function scriptSummary(script: Script) {
  const description = script.description?.trim()
  if (!description || description.replace(/\s+/g, " ") === script.name.trim().replace(/\s+/g, " ")) return ""
  return description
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
      className="h-7 max-w-full gap-1 px-0 text-xs font-medium text-muted-foreground hover:bg-transparent hover:text-foreground has-[>svg]:px-0"
    >
      <span className="truncate">{label}</span>
      <Icon aria-hidden="true" className={column.getIsSorted() ? "size-3.5 text-foreground" : "size-3.5 text-muted-foreground/75"} />
    </Button>
  )
}

export function createScriptColumns({
  locale,
  deletingId,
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
      minSize: 230,
      enableHiding: false,
      meta: meta({ align: "left", grow: true }),
      header: ({ column }) => <SortableHeader column={column} label={t("colName")} />,
      cell: ({ row, table }) => {
        const script = row.original
        const description = scriptSummary(script)
        const showSummary = description && !table.getColumn("description")?.getIsVisible()
        return (
          <div className="min-w-0">
            <div title={script.name} className="truncate font-medium">{script.name}</div>
            {showSummary && <div title={description} className="mt-0.5 truncate text-xs leading-4 text-muted-foreground">{description}</div>}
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
      cell: ({ row }) => {
        const description = scriptSummary(row.original)
        return <span title={description} className="line-clamp-2 text-xs leading-4 text-muted-foreground">{description || "—"}</span>
      },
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
          <pre className="line-clamp-2 whitespace-pre-wrap break-all font-mono text-xs text-muted-foreground dark:text-detail-foreground">
            {row.original.content}
          </pre>
        </div>
      ),
      enableSorting: false,
    },
    {
      id: "tags",
      accessorKey: "tags",
      size: 148,
      minSize: 120,
      meta: meta({ align: "left" }),
      header: t("colTags"),
      cell: ({ row }) => {
        const tags = row.original.tags || []
        if (tags.length === 0) return <span className="text-xs text-muted-foreground">—</span>
        return (
          <div className="flex w-full min-w-0 flex-wrap items-center gap-1" title={tags.join(" · ")}>
            {tags.slice(0, 2).map((tag) => (
              <span key={tag} className="max-w-24 truncate rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground dark:text-detail-foreground">
                {tag}
              </span>
            ))}
            {tags.length > 2 && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">+{tags.length - 2}</span>}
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
        <span title={row.original.author} className="block truncate text-sm text-muted-foreground">{row.original.author || "—"}</span>
      ),
    },
    {
      id: "updated_at",
      accessorKey: "updated_at",
      size: 184,
      minSize: 162,
      meta: meta({ align: "left" }),
      header: ({ column }) => <SortableHeader column={column} label={t("colUpdatedAt")} />,
      cell: ({ row }) => {
        const ts = row.original.updated_at
        const { date, time } = formatTimestamp(ts, locale)
        const label = time ? `${date} ${time}` : date
        return (
          <time dateTime={time ? ts : undefined} title={label} className="block truncate whitespace-nowrap text-xs tabular-nums text-muted-foreground">
            {date}{time && <span className="ml-1.5">{time}</span>}
          </time>
        )
      },
    },
    {
      id: "executions",
      accessorKey: "executions",
      size: 110,
      minSize: 110,
      meta: meta({ align: "right", headerClassName: "[&>button]:flex-row-reverse" }),
      header: ({ column }) => <SortableHeader column={column} label={t("colExecutions")} />,
      cell: ({ row }) => {
        const count = row.original.executions?.toLocaleString(locale) ?? "—"
        return <span title={count} className="block truncate tabular-nums">{count}</span>
      },
    },
    {
      id: "actions",
      meta: meta({
        sticky: "right",
        headerClassName: "@sm/data-table:shadow-[inset_0_-1px_var(--border)]",
        cellClassName: "@sm/data-table:shadow-none",
      }),
      size: 140,
      minSize: 132,
      header: () => t("colActions"),
      cell: ({ row }) => {
        const script = row.original
        const deleting = script.id === deletingId
        const actionLabel = (key: string) => `${t(key)} · ${script.name}`
        return (
          <div className="flex w-full items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon-sm"
              title={t("actionExecuteTitle")}
              aria-label={actionLabel("actionExecuteTitle")}
              onClick={(event) => {
                event.stopPropagation()
                onExecute(script)
              }}
            >
              <Play className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground"
              title={t("actionEdit")}
              aria-label={actionLabel("actionEdit")}
              onClick={(event) => {
                event.stopPropagation()
                onEdit(script)
              }}
            >
              <Edit className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground hover:bg-negative/10 hover:text-negative focus-visible:text-negative aria-disabled:opacity-55"
              title={t("actionDelete")}
              aria-label={actionLabel("actionDelete")}
              aria-disabled={deletingId !== null}
              aria-busy={deleting || undefined}
              onClick={(event) => {
                event.stopPropagation()
                if (deletingId === null) onDelete(script)
              }}
            >
              {deleting ? <LoaderCircle className="motion-safe:animate-spin" /> : <Trash2 />}
            </Button>
          </div>
        )
      },
      enableSorting: false,
    },
  ]

  return columns
}
