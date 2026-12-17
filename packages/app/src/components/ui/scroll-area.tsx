import * as React from "react"
import * as ScrollAreaPrimitive from "@radix-ui/react-scroll-area"

import { cn } from "@/lib/utils"

const ScrollArea = React.forwardRef<
  React.ElementRef<typeof ScrollAreaPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ScrollAreaPrimitive.Root>
>(({ className, children, ...props }, ref) => (
  <ScrollAreaPrimitive.Root ref={ref} className={cn("relative overflow-hidden", className)} {...props}>
    <ScrollAreaPrimitive.Viewport className="h-full w-full rounded-[inherit]">
      {children}
    </ScrollAreaPrimitive.Viewport>
    <ScrollBar />
    <ScrollAreaPrimitive.Corner />
  </ScrollAreaPrimitive.Root>
))
ScrollArea.displayName = ScrollAreaPrimitive.Root.displayName

type ListScrollProps = React.ComponentPropsWithoutRef<"div"> & {
  overlay?: React.ReactNode
  /** 相邻区块之间至少有一条滑轨宽度的留白时使用。 */
  outside?: boolean
  horizontal?: boolean
  viewportClassName?: string
  contentClassName?: string
}

// 布局尺寸交给外层，ref、键盘事件、ARIA 和滚动监听始终指向同一个原生视口。
export const ListScroll = React.forwardRef<HTMLDivElement, ListScrollProps>(function ListScroll(
  { className, children, overlay, outside, horizontal, viewportClassName, contentClassName, ...props }, ref,
) {
  return (
    <ScrollAreaPrimitive.Root
      type="auto"
      className={cn(
        "list-scroll relative grid grid-cols-1 grid-rows-1 overflow-hidden",
        outside && "list-scroll-outside",
        overlay && "list-scroll-overlay",
        className,
      )}
    >
      <ScrollAreaPrimitive.Viewport
        ref={ref}
        className={cn("h-full rounded-[inherit]", viewportClassName)}
        {...props}
      >
        {contentClassName ? <div className={contentClassName}>{children}</div> : children}
      </ScrollAreaPrimitive.Viewport>
      {overlay}
      <ScrollBar className="list-scroll-bar w-(--scroll-rail) border-l-0 py-0.5 pr-[3px] pl-1 transition-opacity motion-reduce:transition-none" />
      {horizontal && (
        <ScrollBar
          orientation="horizontal"
          className="list-scroll-bar h-(--scroll-rail) border-t-0 px-0.5 pt-1 pb-[3px] transition-opacity motion-reduce:transition-none"
        />
      )}
    </ScrollAreaPrimitive.Root>
  )
})

const ScrollBar = React.forwardRef<
  React.ElementRef<typeof ScrollAreaPrimitive.ScrollAreaScrollbar>,
  React.ComponentPropsWithoutRef<typeof ScrollAreaPrimitive.ScrollAreaScrollbar>
>(({ className, orientation = "vertical", ...props }, ref) => (
  <ScrollAreaPrimitive.ScrollAreaScrollbar
    ref={ref}
    orientation={orientation}
    className={cn(
      "flex touch-none select-none transition-colors",
      orientation === "vertical" &&
        "h-full w-2.5 border-l border-l-transparent p-[1px]",
      orientation === "horizontal" &&
        "h-2.5 flex-col border-t border-t-transparent p-[1px]",
      className
    )}
    {...props}
  >
    <ScrollAreaPrimitive.ScrollAreaThumb className="relative flex-1 rounded-full bg-[color:var(--scroll-thumb,var(--border))]" />
  </ScrollAreaPrimitive.ScrollAreaScrollbar>
))
ScrollBar.displayName = ScrollAreaPrimitive.ScrollAreaScrollbar.displayName

export { ScrollArea, ScrollBar }
