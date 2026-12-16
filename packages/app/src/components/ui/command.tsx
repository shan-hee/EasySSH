
import * as React from "react"
import { type DialogProps } from "@radix-ui/react-dialog"
import { MagnifyingGlassIcon } from "@radix-ui/react-icons"
import { Command as CommandPrimitive, useCommandState } from "cmdk"
import { useTranslation } from "react-i18next"

import { cn } from "@/lib/utils"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { useSynchronousSelectedItemScroll } from "@/hooks/use-synchronous-selected-item-scroll"

const Command = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive>
>(({ className, ...props }, ref) => (
  <CommandPrimitive
    ref={ref}
    className={cn(
      "flex h-full w-full flex-col overflow-hidden rounded-md bg-popover text-popover-foreground",
      className
    )}
    {...props}
  />
))
Command.displayName = CommandPrimitive.displayName

type CommandDialogProps = DialogProps & {
  title?: React.ReactNode
  dismissOnEscape?: boolean
  showTitle?: boolean
  shouldFilter?: boolean
  position?: "top" | "center"
  value?: string
  onValueChange?: (value: string) => void
}

const CommandDialog = ({
  children,
  title,
  dismissOnEscape = false,
  showTitle = false,
  shouldFilter = true,
  position = "top",
  value,
  onValueChange,
  ...props
}: CommandDialogProps) => {
  const { t } = useTranslation("common")
  const resolvedTitle = title ?? t("commandMenu", { defaultValue: "快捷命令" })
  return (
    <Dialog {...props}>
      <DialogContent
        dismissOnEscape={dismissOnEscape}
        containerClassName={position === "top" ? "items-start pt-[12vh] sm:pt-[15vh]" : undefined}
        className="overflow-hidden bg-popover p-0"
      >
        <DialogTitle className={showTitle ? "px-4 pt-4 text-sm font-semibold" : "sr-only"}>{resolvedTitle}</DialogTitle>
        <Command
          shouldFilter={shouldFilter}
          value={value}
          onValueChange={onValueChange}
          className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group]:not([hidden])_~[cmdk-group]]:pt-0 [&_[cmdk-group]]:px-2 [&_[cmdk-input-wrapper]_svg]:h-5 [&_[cmdk-input-wrapper]_svg]:w-5 [&_[cmdk-input]]:h-12 [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:py-2 [&_[cmdk-item]_svg]:h-5 [&_[cmdk-item]_svg]:w-5"
        >
          {children}
        </Command>
      </DialogContent>
    </Dialog>
  )
}

const CommandInput = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.Input>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Input>
>(({ className, ...props }, ref) => (
  <div className="flex items-center border-b pl-3 pr-10" cmdk-input-wrapper="">
    <MagnifyingGlassIcon aria-hidden="true" className="mr-2 size-4 shrink-0 text-muted-foreground" />
    <CommandPrimitive.Input
      ref={ref}
      className={cn(
        "flex h-10 w-full rounded-md bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  </div>
))

CommandInput.displayName = CommandPrimitive.Input.displayName

const CommandList = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.List>
>(({ className, label, ...props }, ref) => {
  const { t } = useTranslation("common")
  const listRef = React.useRef<HTMLDivElement>(null)
  const selectedValue = useCommandState((state) => state.value)
  const setListRef = React.useCallback((element: HTMLDivElement | null) => {
    listRef.current = element
    if (typeof ref === "function") return ref(element)
    if (ref) ref.current = element
  }, [ref])

  useSynchronousSelectedItemScroll({ listRef, selectedKey: selectedValue })

  return (
    <CommandPrimitive.List
      ref={setListRef}
      label={label ?? t("searchResults", { defaultValue: "搜索结果" })}
      className={cn("max-h-[360px] overflow-y-auto overflow-x-hidden overscroll-contain scroll-auto [overflow-anchor:none] bg-popover scrollbar-custom", className)}
      {...props}
    />
  )
})

CommandList.displayName = CommandPrimitive.List.displayName

const CommandEmpty = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.Empty>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Empty>
>((props, ref) => (
  <CommandPrimitive.Empty
    ref={ref}
    className="px-4 py-6 text-center text-sm text-muted-foreground text-pretty"
    {...props}
  />
))

CommandEmpty.displayName = CommandPrimitive.Empty.displayName

const CommandGroup = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.Group>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Group>
>(({ className, ...props }, ref) => (
  <CommandPrimitive.Group
    ref={ref}
    className={cn(
      "overflow-hidden p-1 text-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground",
      className
    )}
    {...props}
  />
))

CommandGroup.displayName = CommandPrimitive.Group.displayName

const CommandSeparator = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <CommandPrimitive.Separator
    ref={ref}
    className={cn("-mx-1 h-px bg-divider", className)}
    {...props}
  />
))
CommandSeparator.displayName = CommandPrimitive.Separator.displayName

const CommandItem = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Item>
>(({ className, ...props }, ref) => (
  <CommandPrimitive.Item
    ref={ref}
    className={cn(
      "relative flex cursor-default select-none items-center rounded-md px-2 py-1.5 text-sm outline-none data-[disabled=true]:pointer-events-none data-[selected=true]:bg-surface-selected data-[selected=true]:text-foreground data-[disabled=true]:opacity-50",
      className
    )}
    {...props}
  />
))

CommandItem.displayName = CommandPrimitive.Item.displayName

const CommandShortcut = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement>) => {
  return (
    <span
      className={cn(
        "ml-auto text-xs tracking-widest text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}
CommandShortcut.displayName = "CommandShortcut"

function CommandFooter({ className, children }: React.ComponentProps<"div">) {
  const { t } = useTranslation("common")
  return (
    <div
      data-slot="command-footer"
      className={cn(
        "flex items-center justify-between gap-3 border-t border-divider bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground",
        className,
      )}
    >
      {children ?? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-border bg-background px-1 py-0.5 font-sans text-[10px] leading-none">↑↓</kbd>
            {t("commandHintNavigate", { defaultValue: "选择" })}
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-border bg-background px-1 py-0.5 font-sans text-[10px] leading-none">Enter</kbd>
            {t("commandHintSelect", { defaultValue: "打开" })}
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-border bg-background px-1 py-0.5 font-sans text-[10px] leading-none">Esc</kbd>
            {t("commandHintClose", { defaultValue: "关闭" })}
          </span>
        </div>
      )}
    </div>
  )
}

export {
  Command,
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandSeparator,
  CommandShortcut,
  CommandFooter,
}
