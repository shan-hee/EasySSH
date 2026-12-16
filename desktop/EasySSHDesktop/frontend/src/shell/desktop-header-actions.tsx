import { useMemo } from "react"
import { Button } from "@easyssh/app/components/ui/button"
import { ThemeMenu } from "@easyssh/app/components/theme-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@easyssh/app/components/ui/tooltip"
import {
  Check,
  Languages,
} from "@easyssh/app/desktop"
import type { Locale } from "@easyssh/app/i18n"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@easyssh/app/components/ui/dropdown-menu"
import { useTranslation } from "react-i18next"
import { NotificationCenter } from "@easyssh/app/components/notification-center"
import { ActiveTasksPopover } from "@easyssh/app/components/task-center/active-tasks-popover"
import { desktopNotificationSource } from "../adapters/desktop-notifications-api"
import { createDesktopTaskCenterApi, subscribeDesktopTaskEvents } from "../adapters/desktop-task-center-api"

const localeOptions: Array<{ value: Locale; labelKey: "languageZhCN" | "languageEnUS" }> = [
  { value: "zh-CN", labelKey: "languageZhCN" },
  { value: "en-US", labelKey: "languageEnUS" },
]

export function DesktopHeaderActions({
  locale,
  onLocaleChange,
  onOpenTask,
}: {
  locale: Locale
  onLocaleChange: (locale: Locale) => void
  onOpenTask: (taskID?: string) => void
}) {
  const { t } = useTranslation("headerActions")
  const desktopTaskApi = useMemo(() => createDesktopTaskCenterApi(), [])

  return (
    <div className="flex shrink-0 items-center gap-1">
      <ActiveTasksPopover
        api={desktopTaskApi}
        subscribeEvents={subscribeDesktopTaskEvents}
        onOpenTask={onOpenTask}
      />
      <NotificationCenter source={desktopNotificationSource} onOpenTask={onOpenTask} />

      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={t("languageTooltip")}>
                <Languages />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t("languageTooltip")}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuLabel>{t("languageTitle")}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {localeOptions.map((option) => (
            <DropdownMenuItem key={option.value} role="menuitemradio" aria-checked={locale === option.value} onSelect={() => onLocaleChange(option.value)}>
              <span className="flex-1">{t(option.labelKey)}</span>
              {locale === option.value ? <Check className="size-4" /> : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <ThemeMenu />
    </div>
  )
}
