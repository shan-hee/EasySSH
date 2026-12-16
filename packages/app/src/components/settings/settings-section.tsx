import type * as React from "react"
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
      {(title || description || actions) && (
        <header className="space-y-1.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h3 className="workspace-section-heading flex min-w-0 items-center gap-2">{icon}{title}</h3>
            {actions && <div className="shrink-0 empty:hidden">{actions}</div>}
          </div>
          {description && <p className="text-sm leading-6 text-muted-foreground">{description}</p>}
        </header>
      )}
      <div className="space-y-4">{children}</div>
    </section>
  )
}
