import { ListScroll } from "@/components/ui/scroll-area"
import * as React from "react"
import { AlertTriangle, Bell, CheckCheck, CircleCheck, Eraser, Info, Settings, Trash2, XCircle } from "lucide-react"
import { useTranslation } from "react-i18next"

import { PageLoading } from "@/components/page-loading"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { toast } from "@/components/ui/sonner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { resourceIds } from "@/lib/resource-label"
import { cn } from "@/lib/utils"

export interface NotificationCenterItem {
  id: string
  event_type: string
  severity: "info" | "success" | "warning" | "error"
  title: string
  message: string
  server_name?: string
  source_type?: string
  source_id?: string
  read_at?: string
  created_at: string
}

/** 宿主提供的通知数据源；Web 走服务端接口，桌面走本机服务。 */
export interface NotificationCenterSource {
  list: () => Promise<{ notifications: NotificationCenterItem[]; unread_count: number }>
  markRead: (id: string) => Promise<unknown>
  markAllRead: () => Promise<unknown>
  remove: (id: string) => Promise<unknown>
  clearRead: () => Promise<unknown>
  /** 通知可能变化时回调，返回取消订阅函数。 */
  subscribe: (onChange: () => void) => () => void
}

interface NotificationCenterProps {
  source: NotificationCenterSource
  /** 打开任务中心；传入运行 ID 时定位到该次运行。 */
  onOpenTask: (runId?: string) => void
  /** 打开通知偏好设置（Web 所有者端提供）。 */
  onOpenSettings?: () => void
}

type NotificationFilter = "all" | "critical" | "unread"

interface GroupedNotificationItem {
  latest: NotificationCenterItem
  items: NotificationCenterItem[]
  unreadIds: string[]
}

// 实时事件断开期间的补偿刷新。
const FALLBACK_REFRESH_MS = 60_000

const severityIcons = {
  info: Info,
  success: CircleCheck,
  warning: AlertTriangle,
  error: XCircle,
} as const

function isCriticalSeverity(severity: NotificationCenterItem["severity"]) {
  return severity === "error" || severity === "warning"
}

/** 将连续重复的同源同类通知折叠为一条，避免定时任务连续异常刷屏。 */
function groupConsecutiveNotifications(items: NotificationCenterItem[]): GroupedNotificationItem[] {
  const groups: GroupedNotificationItem[] = []
  for (const item of items) {
    const prev = groups[groups.length - 1]
    const key = `${item.event_type}|${item.severity}|${item.title}|${item.source_type ?? ""}`
    const prevKey = prev
      ? `${prev.latest.event_type}|${prev.latest.severity}|${prev.latest.title}|${prev.latest.source_type ?? ""}`
      : null
    if (prev && prevKey === key && prev.latest.message === item.message) {
      prev.items.push(item)
      if (!item.read_at) prev.unreadIds.push(item.id)
    } else {
      groups.push({
        latest: item,
        items: [item],
        unreadIds: item.read_at ? [] : [item.id],
      })
    }
  }
  return groups
}

export function NotificationCenter({ source, onOpenTask, onOpenSettings }: NotificationCenterProps) {
  const { t, i18n } = useTranslation("headerActions")
  const [open, setOpen] = React.useState(false)
  const [filter, setFilter] = React.useState<NotificationFilter>("all")
  const [items, setItems] = React.useState<NotificationCenterItem[] | null>(null)
  const [unreadCount, setUnreadCount] = React.useState(0)
  const [loadFailed, setLoadFailed] = React.useState(false)
  const requestRef = React.useRef(0)
  const activeFilterRef = React.useRef<HTMLButtonElement>(null)

  const load = React.useCallback(async () => {
    const request = ++requestRef.current
    try {
      const result = await source.list()
      if (request !== requestRef.current) return
      setItems(result.notifications)
      setUnreadCount(result.unread_count)
      setLoadFailed(false)
    } catch (error) {
      if (request !== requestRef.current) return
      console.error("Failed to load notifications:", error)
      setLoadFailed(true)
    }
  }, [source])

  React.useEffect(() => {
    void load()
    let pending: number | null = null
    const unsubscribe = source.subscribe(() => {
      if (pending !== null) return
      pending = window.setTimeout(() => {
        pending = null
        void load()
      }, 200)
    })
    const interval = window.setInterval(() => void load(), FALLBACK_REFRESH_MS)
    return () => {
      unsubscribe()
      window.clearInterval(interval)
      if (pending !== null) window.clearTimeout(pending)
    }
  }, [load, source])

  // 先更新界面，失败时提示并以服务端状态为准。
  const commit = React.useCallback((request: Promise<unknown>, failedMessage: string) => {
    request.catch((error: unknown) => {
      console.error(failedMessage, error)
      toast.error(failedMessage)
      void load()
    })
  }, [load])

  const openGroup = (group: GroupedNotificationItem) => {
    const item = group.latest
    if (item.source_type === "task_run" && item.source_id) {
      setOpen(false)
      onOpenTask(item.source_id)
    }
    if (group.unreadIds.length === 0) return
    const unreadSet = new Set(group.unreadIds)
    const readAt = new Date().toISOString()
    setItems((current) => current?.map((entry) => (unreadSet.has(entry.id) ? { ...entry, read_at: readAt } : entry)) ?? current)
    setUnreadCount((count) => Math.max(0, count - group.unreadIds.length))
    commit(
      Promise.all(group.unreadIds.map((id) => source.markRead(id))),
      t("notificationsMarkReadFailed"),
    )
  }

  const markAllRead = () => {
    const readAt = new Date().toISOString()
    setItems((current) => current?.map((entry) => ({ ...entry, read_at: entry.read_at || readAt })) ?? current)
    setUnreadCount(0)
    commit(source.markAllRead(), t("notificationsMarkAllReadFailed"))
  }

  const clearRead = () => {
    setItems((current) => current?.filter((entry) => !entry.read_at) ?? current)
    commit(source.clearRead(), t("notificationsClearReadFailed"))
  }

  const removeGroup = (group: GroupedNotificationItem) => {
    const removeIds = new Set(group.items.map((entry) => entry.id))
    setItems((current) => current?.filter((entry) => !removeIds.has(entry.id)) ?? current)
    if (group.unreadIds.length > 0) {
      setUnreadCount((count) => Math.max(0, count - group.unreadIds.length))
    }
    commit(
      Promise.all(group.items.map((entry) => source.remove(entry.id))),
      t("notificationsDeleteFailed"),
    )
  }

  const hasRead = items?.some((item) => item.read_at) ?? false
  const criticalCount = React.useMemo(
    () => (items ?? []).filter((item) => isCriticalSeverity(item.severity)).length,
    [items],
  )
  const criticalUnreadCount = React.useMemo(
    () => (items ?? []).filter((item) => !item.read_at && isCriticalSeverity(item.severity)).length,
    [items],
  )

  const visibleGroups = React.useMemo(() => {
    if (!items) return []
    const filtered = items.filter((item) => {
      if (filter === "critical") return isCriticalSeverity(item.severity)
      if (filter === "unread") return !item.read_at
      return true
    })
    return groupConsecutiveNotifications(filtered)
  }, [filter, items])

  const tooltipText = criticalUnreadCount > 0
    ? t("notificationsTooltipCritical", { count: criticalUnreadCount, defaultValue: `${criticalUnreadCount} 条关键提醒` })
    : unreadCount > 0
      ? t("notificationsTooltipUnread", { count: unreadCount, defaultValue: `${unreadCount} 条未读通知` })
      : t("notificationsTooltip")

  return (
    <Popover open={open} onOpenChange={(next) => {
      setOpen(next)
      if (next) void load()
    }}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="icon-sm" className="relative" aria-label={tooltipText}>
              <Bell />
              {criticalUnreadCount > 0 ? (
                <span className="absolute right-0.5 top-0.5 flex min-h-3.5 min-w-3.5 items-center justify-center rounded-full bg-destructive px-1 text-[9px] font-semibold leading-none text-white tabular-nums">
                  {criticalUnreadCount > 99 ? "99+" : criticalUnreadCount}
                </span>
              ) : unreadCount > 0 ? (
                <span className="absolute right-1 top-1 size-2 rounded-full bg-primary ring-2 ring-background" />
              ) : null}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">{tooltipText}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" sideOffset={8} className="w-[min(400px,calc(100vw-24px))] p-0 [--wails-draggable:no-drag]">
        <div className="flex h-11 items-center gap-0.5 pl-3 pr-1.5">
          <span className="flex-1 text-sm font-semibold">{t("notificationsTitle")}</span>
          {onOpenSettings ? (
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-7"
              onClick={() => {
                setOpen(false)
                onOpenSettings()
              }}
              title={t("notificationsSettings", { defaultValue: "通知偏好" })}
              aria-label={t("notificationsSettings", { defaultValue: "通知偏好" })}
            >
              <Settings className="size-3.5" />
            </Button>
          ) : null}
          <Button variant="ghost" size="icon-sm" className="size-7" disabled={unreadCount === 0} onClick={event => { if (event.detail === 0) activeFilterRef.current?.focus({ preventScroll: true }); markAllRead() }} title={t("notificationsMarkAllRead")} aria-label={t("notificationsMarkAllRead")}>
            <CheckCheck className="size-4" />
          </Button>
          <Button variant="ghost" size="icon-sm" className="size-7" disabled={!hasRead} onClick={event => { if (event.detail === 0) activeFilterRef.current?.focus({ preventScroll: true }); clearRead() }} title={t("notificationsClearRead")} aria-label={t("notificationsClearRead")}>
            <Eraser className="size-4" />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-1 border-b border-divider px-2.5 pb-1.5">
          {([
            { id: "all", label: t("notificationsFilterAll", { defaultValue: "全部" }), count: items?.length ?? 0 },
            { id: "critical", label: t("notificationsFilterCritical", { defaultValue: "关键" }), count: criticalCount },
            { id: "unread", label: t("notificationsFilterUnread", { defaultValue: "未读" }), count: unreadCount },
          ] as const).map((tab) => (
            <Button
              key={tab.id}
              ref={filter === tab.id ? activeFilterRef : undefined}
              type="button"
              variant={filter === tab.id ? "secondary" : "ghost"}
              size="sm"
              className="h-8 gap-1 px-2 text-xs"
              aria-pressed={filter === tab.id}
              onClick={() => setFilter(tab.id)}
            >
              <span>{tab.label}</span>
              {tab.count > 0 ? (
                <span className={cn(
                  "rounded-full px-1 text-[10px] tabular-nums",
                  tab.id === "critical" && criticalUnreadCount > 0
                    ? "bg-destructive/15 text-destructive"
                    : "text-muted-foreground",
                )}>
                  {tab.count}
                </span>
              ) : null}
            </Button>
          ))}
        </div>

        <ListScroll role="region" aria-label={t("notificationsTitle")} className="min-h-28 max-h-[min(27.5rem,54dvh)]" contentClassName="pb-2">
          {visibleGroups.length > 0 ? (
            <div className="divide-y divide-divider">
              {loadFailed && <div role="alert" className="px-3 py-2 text-xs text-muted-foreground">{t("notificationsLoadFailed")} <Button variant="link" size="sm" onClick={() => void load()}>{t("notificationsRetry")}</Button></div>}
              {visibleGroups.map((group) => {
                const item = group.latest
                const Icon = severityIcons[item.severity] ?? Info
                const unread = group.unreadIds.length > 0
                const title = t(`notificationEvents.${item.event_type}`, { defaultValue: item.title })
                const message = item.event_type.startsWith("task.")
                  ? item.message?.trim().replace(/ · ([\da-f,-]+)(?=[：（]|$)/i, (suffix, value: string) => {
                      const ids = resourceIds(value)
                      if (!ids.length) return suffix
                      if (ids.length > 1) return " · " + t("notificationTargets", { count: ids.length })
                      return item.server_name ? " · " + item.server_name : ""
                    })
                  : item.message?.trim()
                const date = new Date(item.created_at)
                return (
                  <div key={item.id} className="group relative flex gap-3 py-2.5 pl-4 pr-1.5 transition-colors hover:bg-surface-hover focus-within:bg-surface-hover">
                    {unread ? (
                      <span
                        className={cn(
                          "absolute left-1.5 top-[17px] size-1.5 rounded-full",
                          isCriticalSeverity(item.severity) ? "bg-destructive" : "bg-primary",
                        )}
                      />
                    ) : null}
                    <Icon aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", severityClassName(item.severity))} />
                    <button type="button" className="min-w-0 flex-1 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-ring" onClick={() => openGroup(group)} title={title}>
                      <span className="flex items-baseline gap-2">
                        <span className={cn("min-w-0 flex-1 truncate text-sm", unread ? "font-medium" : "text-muted-foreground")}>
                          {unread && <span className="sr-only">{t("notificationsFilterUnread")} · </span>}{title}
                        </span>
                        {group.items.length > 1 ? (
                          <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
                            ×{group.items.length}
                          </span>
                        ) : null}
                        <time dateTime={item.created_at} title={Number.isFinite(date.getTime()) ? date.toLocaleString(i18n.language) : undefined} className="shrink-0 text-xs tabular-nums text-muted-foreground">
                          {formatNotificationTime(item.created_at, i18n.language)}
                        </time>
                      </span>
                      {message && message !== title.trim() ? <span className="mt-0.5 line-clamp-2 text-xs leading-5 text-muted-foreground">{message}</span> : null}
                    </button>
                    <Button variant="ghost" size="icon-sm" className="size-7 shrink-0 text-muted-foreground hover:text-negative focus-visible:text-negative pointer-fine:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" onClick={event => { if (event.detail === 0) activeFilterRef.current?.focus({ preventScroll: true }); removeGroup(group) }} title={t("notificationsDelete")} aria-label={t("notificationsDelete") + " · " + title}>
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                )
              })}
            </div>
          ) : loadFailed ? (
            <div className="flex flex-col items-center gap-3 px-4 py-12 text-center text-sm text-muted-foreground">
              {t("notificationsLoadFailed")}
              <Button variant="outline" size="sm" onClick={() => void load()}>{t("notificationsRetry")}</Button>
            </div>
          ) : items === null ? (
            <PageLoading className="min-h-0 py-12" />
          ) : (
            <div className="px-4 py-12 text-center text-sm text-muted-foreground">
              {filter === "critical"
                ? t("notificationsEmptyCritical", { defaultValue: "暂无关键告警" })
                : filter === "unread"
                  ? t("notificationsEmptyUnread", { defaultValue: "暂无未读通知" })
                  : t("notificationsEmpty")}
            </div>
          )}
        </ListScroll>
        <div className="border-t border-divider p-1">
          <Button variant="ghost" size="sm" className="w-full text-xs text-muted-foreground" onClick={() => {
            setOpen(false)
            onOpenTask()
          }}>
            {t("notificationsViewAll")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function severityClassName(severity: NotificationCenterItem["severity"]) {
  if (severity === "success") return "text-positive"
  if (severity === "warning") return "text-caution"
  if (severity === "error") return "text-negative"
  return "text-muted-foreground"
}

function formatNotificationTime(value: string, locale: string) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return "—"
  const elapsedSeconds = Math.round((Date.now() - date.getTime()) / 1000)
  if (elapsedSeconds >= 0 && elapsedSeconds < 3600 * 24) {
    const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" })
    if (elapsedSeconds < 60) return relative.format(0, "second")
    if (elapsedSeconds < 3600) return relative.format(-Math.floor(elapsedSeconds / 60), "minute")
    return relative.format(-Math.floor(elapsedSeconds / 3600), "hour")
  }
  const sameYear = date.getFullYear() === new Date().getFullYear()
  return new Intl.DateTimeFormat(locale, {
    ...(sameYear ? {} : { year: "numeric" }),
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
}
