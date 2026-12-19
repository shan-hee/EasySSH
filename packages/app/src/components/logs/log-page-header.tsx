import { useTranslation } from "react-i18next"
import { PageHeader } from "@/components/page-header"
import { useRuntime } from "@/shell/runtime/runtime-provider"

export function LogPageHeader() {
  const { runtime } = useRuntime()
  const { t } = useTranslation("nav")
  const title = runtime?.capabilities.activity_log || runtime?.capabilities.audit
    ? t("logCenter")
    : t("operationLogs")
  return <PageHeader title={title} />
}
