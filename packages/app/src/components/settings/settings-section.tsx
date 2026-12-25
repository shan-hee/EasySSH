import type * as React from "react"
import { FormDialogHint } from "@/components/ui/form-dialog"
import { cn } from "@/lib/utils"

interface SettingsSectionProps {
  title: string
  description?: string
  children: React.ReactNode
  icon?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}

export function SettingsSection({
  title,
  description,
  children,
  icon,
  actions,
  className,
}: SettingsSectionProps) {
  return (
    <section className={cn("min-w-0 space-y-4", className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          {title && (
            <div className="flex min-w-0 items-center gap-1">
              <h3 className="workspace-section-heading flex min-w-0 items-center gap-2">{icon}<span className="[overflow-wrap:anywhere]">{title}</span></h3>
              {description && <FormDialogHint ariaLabel={description}>{description}</FormDialogHint>}
            </div>
          )}
          {actions && <div className="shrink-0 empty:hidden">{actions}</div>}
        </header>
      )}
      <div className="space-y-4">{children}</div>
    </section>
  )
}
