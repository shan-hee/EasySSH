import type { ReactNode, Ref } from "react"
import { Check, Info } from "lucide-react"
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ListScroll } from "@/components/ui/scroll-area"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/**
 * Standard DialogContent classes for structured form dialogs:
 * fixed header, optional tab bar, independently scrollable body, fixed footer.
 */
export const FORM_DIALOG_CONTENT_CLASS =
  "flex max-h-[calc(100dvh-2rem)] min-w-0 flex-col gap-0 overflow-hidden p-0"

export function FormDialogHint({
  ariaLabel,
  children,
  side = "top",
}: {
  ariaLabel: string
  children: ReactNode
  side?: "top" | "right" | "bottom" | "left"
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground/75 transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Info className="size-3.5" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent side={side}>{children}</TooltipContent>
    </Tooltip>
  )
}

export function FormDialogHeader({
  icon,
  title,
  description,
  srOnlyDescription = false,
  badge,
  className,
  titleRef,
}: {
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  srOnlyDescription?: boolean
  badge?: ReactNode
  className?: string
  titleRef?: Ref<HTMLHeadingElement>
}) {
  return (
    <DialogHeader
      className={cn(
        "shrink-0 border-b border-divider px-5 py-4 pr-12 sm:px-6",
        className,
      )}
    >
      <div className="flex items-start gap-3">
        {icon ? (
          <span className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        <div className="min-w-0 flex-1 text-left">
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle ref={titleRef} tabIndex={titleRef ? -1 : undefined} className="truncate pr-0 text-base">{title}</DialogTitle>
            {badge}
            {description && !srOnlyDescription && typeof description === "string" ? (
              <FormDialogHint ariaLabel={description}>{description}</FormDialogHint>
            ) : null}
          </div>
          {description ? (
            <DialogDescription
              className="sr-only"
            >
              {description}
            </DialogDescription>
          ) : null}
        </div>
      </div>
    </DialogHeader>
  )
}

export function FormDialogBody({
  children,
  disabled,
  className,
  contentClassName,
}: {
  children: ReactNode
  disabled?: boolean
  className?: string
  contentClassName?: string
}) {
  return (
    <ListScroll
      className={cn("min-h-0 flex-1", className)}
      viewportClassName="overscroll-contain"
      contentClassName={cn("px-5 py-4 sm:px-6 sm:py-5", contentClassName)}
    >
      {disabled !== undefined ? (
        <fieldset disabled={disabled} className="min-w-0 space-y-4">
          {children}
        </fieldset>
      ) : (
        <div className="min-w-0 space-y-4">{children}</div>
      )}
    </ListScroll>
  )
}

export function FormDialogTabs({
  value,
  onValueChange,
  defaultValue,
  className,
  children,
}: {
  value?: string
  onValueChange?: (value: string) => void
  defaultValue?: string
  className?: string
  children: ReactNode
}) {
  return (
    <Tabs
      value={value}
      onValueChange={onValueChange}
      defaultValue={defaultValue}
      className={cn("flex min-h-0 flex-1 flex-col gap-0 overflow-hidden", className)}
    >
      {children}
    </Tabs>
  )
}

export function FormDialogTabList({
  children,
  className,
  wrapperClassName,
  ariaLabel,
}: {
  children: ReactNode
  className?: string
  wrapperClassName?: string
  ariaLabel?: string
}) {
  return (
    <div
      className={cn(
        "shrink-0 border-b border-divider/60 px-5 py-2.5 sm:px-6",
        wrapperClassName,
      )}
    >
      <TabsList
        aria-label={ariaLabel}
        className={cn(
          "grid h-auto w-full grid-flow-col auto-cols-fr gap-1 rounded-[var(--radius-lg)] bg-muted/50 p-1",
          className,
        )}
      >
        {children}
      </TabsList>
    </div>
  )
}

export type FormDialogTabStatus = "none" | "complete" | "configured" | "error"

export function FormDialogTabTrigger({
  value,
  children,
  icon,
  badge,
  status = "none",
  disabled,
  className,
}: {
  value: string
  children: ReactNode
  icon?: ReactNode
  badge?: ReactNode
  status?: FormDialogTabStatus
  disabled?: boolean
  className?: string
}) {
  return (
    <TabsTrigger
      value={value}
      disabled={disabled}
      className={cn(
        "h-auto gap-1.5 whitespace-normal px-2.5 py-1.5 text-xs data-[state=active]:bg-background data-[state=active]:shadow-xs dark:data-[state=active]:bg-surface-selected sm:text-sm",
        className,
      )}
    >
      {status === "complete" ? (
        <Check className="size-3 shrink-0 stroke-[2.75] text-positive" aria-hidden="true" />
      ) : status === "error" ? (
        <span className="size-1.5 shrink-0 rounded-full bg-negative" aria-hidden="true" />
      ) : status === "configured" ? (
        <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
      ) : icon ? (
        <span className="hidden shrink-0 sm:inline-flex" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span className="truncate">{children}</span>
      {badge !== undefined && badge !== null && badge !== "" ? (
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal leading-none tabular-nums text-muted-foreground">
          {badge}
        </span>
      ) : null}
    </TabsTrigger>
  )
}

export function FormDialogTabContent({
  value,
  disabled,
  className,
  contentClassName,
  children,
}: {
  value: string
  disabled?: boolean
  className?: string
  contentClassName?: string
  children: ReactNode
}) {
  return (
    <TabsContent
      value={value}
      className={cn(
        "mt-0 flex min-h-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden",
        className,
      )}
    >
      <ListScroll
        className="min-h-0 flex-1"
        viewportClassName="overscroll-contain"
        contentClassName={cn("px-5 py-4 sm:px-6 sm:py-5", contentClassName)}
      >
        {disabled !== undefined ? (
          <fieldset disabled={disabled} className="min-w-0 space-y-4">
            {children}
          </fieldset>
        ) : (
          <div className="min-w-0 space-y-4">{children}</div>
        )}
      </ListScroll>
    </TabsContent>
  )
}

export function FormDialogFooter({
  status,
  statusTone = "muted",
  statusRole,
  showStatusDot = false,
  className,
  children,
}: {
  status?: ReactNode
  statusTone?: "muted" | "caution" | "negative" | "positive"
  statusRole?: "status" | "alert"
  showStatusDot?: boolean
  className?: string
  children: ReactNode
}) {
  const toneText =
    statusTone === "negative"
      ? "text-negative"
      : statusTone === "caution"
        ? "text-caution"
        : statusTone === "positive"
          ? "text-positive"
          : "text-muted-foreground"
  const toneDot =
    statusTone === "negative"
      ? "bg-negative"
      : statusTone === "caution"
        ? "bg-caution"
        : statusTone === "positive"
          ? "bg-positive"
          : "bg-muted-foreground/50"

  return (
    <DialogFooter
      className={cn(
        "shrink-0 flex-row flex-wrap items-center justify-between gap-3 border-t border-divider px-5 py-3 sm:justify-between sm:px-6",
        className,
      )}
    >
      {status ? (
        <div
          role={statusRole ?? (statusTone === "negative" ? "alert" : "status")}
          className={cn(
            "flex min-w-0 flex-1 basis-48 items-center gap-2 text-xs leading-5",
            toneText,
          )}
        >
          {showStatusDot ? (
            <span className={cn("size-2 shrink-0 rounded-full", toneDot)} aria-hidden="true" />
          ) : null}
          <span className="min-w-0 max-h-20 overflow-y-auto break-words">{status}</span>
        </div>
      ) : null}
      <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
        {children}
      </div>
    </DialogFooter>
  )
}
