import { NavLink } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { PageHeader } from "@/components/page-header"
import { useRuntime } from "@/shell/runtime/runtime-provider"

// Each view keeps its own route guard, data loader and URL filters.
export function LogPageHeader() {
  const { runtime } = useRuntime()
  const { t } = useTranslation("nav")
  if (!runtime?.capabilities.activity_log || !runtime.capabilities.audit) {
    return <PageHeader title={t(runtime?.capabilities.audit ? "logs" : "operationLogs")} />
  }
  return (
    <>
      <PageHeader title={t("logCenter")} />
      <nav aria-label={t("logCenter")} className="workspace-gutters flex shrink-0 gap-5 pt-4 md:pt-5">
        {(["operation-logs", "logs"] as const).map(path => (
          <NavLink key={path} to={`/dashboard/${path}`}
            className="flex h-9 items-center border-b-2 border-transparent px-0.5 text-sm font-medium text-muted-foreground hover:text-foreground aria-[current=page]:border-current aria-[current=page]:font-semibold aria-[current=page]:text-foreground">
            {t(path === "logs" ? "logs" : "operationLogs")}
          </NavLink>
        ))}
      </nav>
    </>
  )
}
