import type { ComponentProps } from "react"

import { cn } from "@/lib/utils"

type DashboardPageWidth = "fluid" | "wide" | "content" | "reading"

const WIDTH_CLASSES: Record<DashboardPageWidth, string> = {
  fluid: "w-full",
  wide: "w-full max-w-[var(--dashboard-width)]",
  content: "w-full max-w-[var(--dashboard-width)]",
  reading: "w-full max-w-[var(--reading-width)]",
}

/**
 * 普通管理页的统一内容画布。
 *
 * 视口型工作区（终端、AI 助手）使用各自的全屏布局，不使用此组件。
 *
 * 所有管理页左边缘默认与 PageHeader `<h1>` 严格齐平（由 workspace-gutters 控制），
 * 仅在需要时通过 `maxWidth` 限制内容最大阅读宽度，避免各页各自 `mx-auto` 导致左侧错位。
 */
export function DashboardPageContent({
  className,
  maxWidth = "fluid",
  ...props
}: ComponentProps<"div"> & { maxWidth?: DashboardPageWidth }) {
  return (
    <div
      className={cn(
        "workspace-page workspace-gutters flex min-h-[min(32rem,100dvh)] min-w-0 flex-1 flex-col gap-5 py-4 md:py-5",
        WIDTH_CLASSES[maxWidth],
        className,
      )}
      {...props}
    />
  )
}
