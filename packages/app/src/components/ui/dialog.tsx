import * as React from "react"
import { useTranslation } from "react-i18next"
import { AnimatePresence, motion } from "motion/react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { XIcon } from "lucide-react"

import { ModalOpenContext, useModalMotion, useModalOpenState, useModalReturnFocus } from "./modal-motion"
import { cn } from "@/lib/utils"
import { useDialogSizeAnimation } from "@/hooks/use-dialog-size-animation"

function Dialog({
  open,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  const state = useModalOpenState({ open, defaultOpen, onOpenChange })
  return (
    <ModalOpenContext.Provider value={state.open}>
      <DialogPrimitive.Root data-slot="dialog" {...props} {...state} />
    </ModalOpenContext.Provider>
  )
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  const animation = useModalMotion("overlay")
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-black/35 dark:bg-black/55",
        className
      )}
      {...props}
      asChild
    >
      <motion.div {...animation} />
    </DialogPrimitive.Overlay>
  )
}

// Focus the form shell so opening it doesn't activate a tooltip or a picker.
function focusFormDialog(event: Event) {
  const content = event.currentTarget
  if (content instanceof HTMLElement && content.querySelector("[data-form-dialog-title]")) {
    event.preventDefault()
    content.focus({ preventScroll: true })
  }
}

/** Keep this shell mounted; Root.open lets Motion finish exiting before disposal. */
function DialogContent({
  ref,
  className,
  children,
  showCloseButton = true,
  onExitComplete,
  overlayClassName,
  containerClassName,
  dismissOnEscape = true,
  onEscapeKeyDown,
  onInteractOutside,
  onPointerDownOutside,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  onExitComplete?: () => void
  overlayClassName?: string
  containerClassName?: string
  showCloseButton?: boolean
  dismissOnEscape?: boolean
}) {
  const contentRef = useDialogSizeAnimation(ref)
  const { t } = useTranslation("common")
  const open = React.useContext(ModalOpenContext)
  const animation = useModalMotion()
  const focus = useModalReturnFocus(onOpenAutoFocus ?? focusFormDialog, onCloseAutoFocus)
  return (
    <AnimatePresence onExitComplete={onExitComplete}>
      {open && (
        <DialogPortal forceMount>
          <DialogOverlay forceMount className={overlayClassName} />
          <div className={cn("fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none", containerClassName)}>
            <DialogPrimitive.Content
              forceMount
              asChild
              ref={contentRef}
              data-slot="dialog-content"
              className={cn(
                "dialog-scrollbar-root bg-background dark:bg-popover dark:text-popover-foreground pointer-events-auto data-[state=closed]:pointer-events-none relative grid w-full max-w-full gap-4 rounded-[var(--radius-xl)] border p-5 shadow-lg sm:max-w-lg",
                className
              )}
              {...focus}
              onEscapeKeyDown={(event) => {
                onEscapeKeyDown?.(event)
                const target = event.target as HTMLElement | null
                if (
                  !dismissOnEscape ||
                  event.isComposing ||
                  event.keyCode === 229 ||
                  Boolean(target?.closest(".monaco-editor, .xterm"))
                ) {
                  event.preventDefault()
                }
              }}
              onInteractOutside={(event) => {
                onInteractOutside?.(event)
                event.preventDefault()
              }}
              onPointerDownOutside={(event) => {
                onPointerDownOutside?.(event)
                event.preventDefault()
              }}
              {...props}
            >
              <motion.div {...animation}>
                {children}
                {showCloseButton && (
                  <DialogPrimitive.Close
                    data-slot="dialog-close"
                    className="ring-offset-background focus:ring-ring text-muted-foreground absolute top-3.5 right-3 inline-flex size-8 items-center justify-center rounded-[var(--radius-md)] opacity-75 hover:bg-accent dark:hover:bg-surface-hover dark:hover:text-foreground transition-opacity hover:opacity-100 focus-visible:ring-2 focus-visible:ring-offset-2 focus:outline-hidden disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
                  >
                    <XIcon />
                    <span className="sr-only">{t("close")}</span>
                  </DialogPrimitive.Close>
                )}
              </motion.div>
            </DialogPrimitive.Content>
          </div>
        </DialogPortal>
      )}
    </AnimatePresence>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-1.5 text-left", className)}
      {...props}
    />
  )
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    />
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("pr-7 text-base leading-6 font-semibold", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
