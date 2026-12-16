import * as React from "react"
import { Loader2 } from "lucide-react"

import { cn } from "@/lib/utils"

export type StatusTone = "positive" | "caution" | "negative" | "active" | "neutral"

const TONE_TEXT_CLASS: Record<StatusTone, string> = {
  positive: "text-positive",
  caution: "text-caution",
  negative: "text-negative",
  active: "text-foreground",
  neutral: "text-muted-foreground",
}

const TONE_DOT_CLASS: Record<StatusTone, string> = {
  positive: "bg-positive",
  caution: "bg-caution",
  negative: "bg-negative",
  active: "bg-primary",
  neutral: "bg-muted-foreground/45",
}

export interface StatusIndicatorProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: StatusTone
  label?: React.ReactNode
  loading?: boolean
  dot?: boolean
  compact?: boolean
}

/**
 * 统一语义状态指示原语：全站保持一致的 6px 语义色点（或加载动画）+ 文本明度体系。
 */
export function StatusIndicator({
  tone = "neutral",
  label,
  loading = false,
  dot = true,
  compact = false,
  className,
  children,
  ...props
}: StatusIndicatorProps) {
  return (
    <span
      data-slot="status-indicator"
      data-tone={tone}
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap font-medium",
        compact ? "text-xs" : "text-[13px]",
        TONE_TEXT_CLASS[tone],
        className,
      )}
      {...props}
    >
      {loading ? (
        <Loader2 aria-hidden="true" className="size-3 shrink-0 animate-spin text-muted-foreground" />
      ) : dot ? (
        <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", TONE_DOT_CLASS[tone])} />
      ) : null}
      {(children ?? label) != null && <span>{children ?? label}</span>}
    </span>
  )
}
