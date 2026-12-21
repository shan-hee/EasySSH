import type { ReactElement } from "react"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { buttonVariants } from "@/components/ui/button"
import { useTranslation } from "react-i18next"

interface ConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string | ReactElement
  confirmText?: string
  cancelText?: string
  variant?: "default" | "destructive"
  onConfirm: () => void
  onExitComplete?: () => void
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmText,
  cancelText,
  variant = "default",
  onConfirm,
  onExitComplete,
}: ConfirmDialogProps) {
  const { t: tCommon } = useTranslation("common")

  const effectiveCancelText = cancelText ?? tCommon("cancel")
  const effectiveConfirmText = confirmText ?? tCommon("confirm")

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent onExitComplete={onExitComplete}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription asChild={typeof description !== "string"}>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{effectiveCancelText}</AlertDialogCancel>
          <AlertDialogAction className={buttonVariants({ variant })} onClick={() => onConfirm()}>
            {effectiveConfirmText}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
