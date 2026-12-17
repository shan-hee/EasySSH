import type { ComponentProps } from "react"

import { cn } from "@/lib/utils"

/**
 * 普通管理页的统一内容画布。
 *
 * 管理页和终端选服页用 workspace-constrained 居中。实际终端会话和 AI 助手使用各自的全屏布局。
 *
 * 表格页传入 `min-h-auto` 并把 DataTable 作为直接子项：画布填满可视高度，高度不够时只压缩
 * 表格行区域并在其内部滚动；概览、工具栏、分页等固定部分本身放不下时才由外层页面滚动。
 */
export function DashboardPageContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "workspace-page workspace-gutters flex min-h-[min(32rem,100dvh)] min-w-0 flex-1 flex-col gap-5 py-4 md:py-5",
        className,
      )}
      {...props}
    />
  )
}
