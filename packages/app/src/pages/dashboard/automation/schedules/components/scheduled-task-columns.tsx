import type { Column, ColumnDef } from "@tanstack/react-table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  AlertTriangle,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Calendar,
  Play,
  Pause,
  Edit,
  History,
  Trash2,
  CheckCircle,
  XCircle,
  Zap,
  MoreHorizontal,
  Terminal,
  FileText,
  Upload,
  Download,
} from "lucide-react"
import { type ScheduledTask } from "@/lib/api"
import type { DataTableColumnMeta } from "@/components/ui/column-meta"

interface ScheduledTaskColumnsOptions {
  busy: boolean
  onToggle: (taskId: string, enabled: boolean) => void
  onTrigger: (taskId: string) => void
  onEdit: (task: ScheduledTask) => void
  onDelete: (taskId: string) => void
  onViewRuns?: (task: ScheduledTask) => void
  formatDate: (dateString: string | undefined) => string
}

type I18nValues = Record<string, string | number | Date>
type I18nT = (key: string, values?: I18nValues) => string

function SortableHeader<TValue>({
  column,
  label,
}: {
  column: Column<ScheduledTask, TValue>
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

function getTypeIcon(type: string) {
  switch (type) {
    case "command":
      return <Terminal className="h-4 w-4" />
    case "script":
      return <FileText className="h-4 w-4" />
    case "sftp_upload":
      return <Upload className="h-4 w-4" />
    case "sftp_download":
      return <Download className="h-4 w-4" />
    default:
      return <Calendar className="h-4 w-4" />
  }
}

function calculateSuccessRateNumber(task: ScheduledTask): number {
  if (task.run_count === 0) return -1
  const successCount = Math.max(0, task.run_count - task.failure_count)
  return (successCount / task.run_count) * 100
}

export function createScheduledTaskColumns(
  t: I18nT,
  options: ScheduledTaskColumnsOptions
): ColumnDef<ScheduledTask>[] {
  const { busy, onToggle, onTrigger, onEdit, onDelete, onViewRuns, formatDate } = options

  const meta = (m: DataTableColumnMeta): DataTableColumnMeta => m

  return [
    {
      id: "task_name",
      accessorKey: "task_name",
      size: 280,
      minSize: 240,
      meta: meta({ align: "left" }),
      header: ({ column }) => <SortableHeader column={column} label={t("tableColTaskName")} />,
      cell: ({ row }) => {
        const task = row.original
        return (
          <div className="flex w-full min-w-0 flex-col py-0.5">
            <span title={task.task_name} className="truncate font-medium">{task.task_name}</span>
            {task.description && (
              <span className="truncate text-xs text-muted-foreground">
                {task.description}
              </span>
            )}
          </div>
        )
      },
    },

    {
      id: "task_type",
      accessorKey: "task_type",
      size: 140,
      minSize: 120,
      meta: meta({ align: "left" }),
      header: ({ column }) => <SortableHeader column={column} label={t("tableColType")} />,
      cell: ({ row }) => {
        const type = row.original.task_type
        const typeLabels: Record<string, string> = {
          command: t("typeCommand"),
          script: t("typeScript"),
          sftp_upload: t("typeSftpUpload"),
          sftp_download: t("typeSftpDownload"),
        }
        return (
          <div className="flex w-full min-w-0 items-center gap-2">
            {getTypeIcon(type)}
            <span className="truncate text-sm">{typeLabels[type] || type}</span>
          </div>
        )
      },
    },

    {
      id: "cron_expression",
      accessorKey: "cron_expression",
      size: 160,
      minSize: 140,
      meta: meta({ align: "left" }),
      header: t("tableColCron"),
      cell: ({ row }) => {
        const cron = row.original.cron_expression
        return (
          <div className="min-w-0">
            <code className="block truncate text-xs" title={cron}>{cron}</code>
            <span className="block truncate text-xs text-muted-foreground" title={row.original.timezone}>{row.original.timezone}</span>
          </div>
        )
      },
    },

    {
      id: "enabled",
      accessorKey: "enabled",
      size: 120,
      minSize: 100,
      meta: meta({ align: "left" }),
      header: ({ column }) => <SortableHeader column={column} label={t("tableColStatus")} />,
      cell: ({ row }) => {
        const task = row.original
        return task.enabled
          ? <Badge variant="outline" className="text-positive">{t("statusEnabled")}</Badge>
          : <Badge variant="secondary">{t("statusDisabled")}</Badge>
      },
    },

    {
      id: "last_run_at",
      accessorKey: "last_run_at",
      size: 200,
      minSize: 170,
      meta: meta({ align: "left" }),
      header: ({ column }) => <SortableHeader column={column} label={t("tableColLastRun")} />,
      cell: ({ row }) => {
        const task = row.original
        return (
          <div className="flex w-full min-w-0 flex-col py-0.5 text-sm">
            <span className="truncate tabular-nums">{formatDate(task.last_run_at)}</span>
            {task.last_status && (
              <div className="mt-1 flex items-center gap-1">
                {task.last_status === "success" ? (
                  <CheckCircle className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : task.last_status === "canceled" || task.last_status === "unknown" ? (
                  <AlertTriangle className="h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400" />
                ) : (
                  <XCircle className="h-3 w-3 shrink-0 text-destructive" />
                )}
                <span className="truncate text-xs text-muted-foreground">
                  {task.last_status === "success"
                    ? t("lastStatusSuccess")
                    : task.last_status === "canceled"
                      ? t("lastStatusCanceled")
                      : task.last_status === "unknown"
                        ? t("lastStatusUnknown")
                        : t("lastStatusFailed")}
                </span>
              </div>
            )}
          </div>
        )
      },
    },

    {
      id: "next_run_at",
      accessorKey: "next_run_at",
      size: 180,
      minSize: 150,
      meta: meta({ align: "left" }),
      header: ({ column }) => <SortableHeader column={column} label={t("tableColNextRun")} />,
      cell: ({ row }) => {
        const nextRun = row.original.enabled ? row.original.next_run_at : undefined
        return <span className="block truncate tabular-nums text-sm">{formatDate(nextRun)}</span>
      },
    },

    {
      id: "run_count",
      accessorKey: "run_count",
      size: 100,
      minSize: 80,
      meta: meta({ align: "center" }),
      header: ({ column }) => <SortableHeader column={column} label={t("tableColRunCount")} />,
      cell: ({ row }) => {
        const count = row.original.run_count?.toLocaleString() ?? "—"
        return <span title={count} className="block truncate tabular-nums text-sm">{count}</span>
      },
    },

    {
      id: "success_rate",
      accessorFn: (row) => calculateSuccessRateNumber(row),
      size: 110,
      minSize: 90,
      meta: meta({ align: "center" }),
      header: ({ column }) => <SortableHeader column={column} label={t("tableColSuccessRate")} />,
      cell: ({ row }) => {
        const rate = calculateSuccessRateNumber(row.original)
        return (
          <span className="block tabular-nums text-sm text-muted-foreground">
            {rate < 0 ? "-" : `${rate.toFixed(1)}%`}
          </span>
        )
      },
    },

    {
      id: "actions",
      meta: meta({ sticky: "right" }),
      size: onViewRuns ? 174 : 136,
      header: () => t("tableColActions"),
      cell: ({ row }) => {
        const task = row.original
        return (
          <div className="flex w-full items-center gap-1">
            <Button variant="ghost" size="icon-sm" title={t("actionEdit")} aria-label={t("actionEdit")}
              onClick={() => onEdit(task)}><Edit /></Button>
            {onViewRuns && (
              <Button variant="ghost" size="icon-sm" title={t("actionViewRuns")} aria-label={t("actionViewRuns")}
                onClick={() => onViewRuns(task)}><History /></Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              aria-label={task.enabled ? t("tooltipToggleDisable") : t("tooltipToggleEnable")}
              onClick={() => onToggle(task.id, task.enabled)}
              className="h-8 w-8 p-0"
              title={task.enabled ? t("tooltipToggleDisable") : t("tooltipToggleEnable")}
            >
              {task.enabled ? (
                <Pause className="h-4 w-4" />
              ) : (
                <Play className="h-4 w-4" />
              )}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" disabled={busy} className="h-8 w-8 p-0" title={t("tableColActions")} aria-label={t("tableColActions")}>
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => onTrigger(task.id)}>
                  <Zap className="mr-2 h-4 w-4" />
                  {t("actionImmediateRun")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => onDelete(task.id)}
                  className="text-destructive"
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  {t("actionDelete")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )
      },
    },
  ]
}
