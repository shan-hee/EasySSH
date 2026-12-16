import { useMemo } from "react"

import { TaskCenterView } from "@easyssh/app/components/task-center/task-center-view"
import type { Locale } from "@easyssh/app/i18n"
import { createDesktopTaskCenterApi, subscribeDesktopTaskEvents } from "../adapters/desktop-task-center-api"
import { DesktopPageContent, DesktopWebViewShell } from "./desktop-view-shell"

export function DesktopTaskCenterView({
  locale,
  requestedRunID,
  onClearRequestedRun,
}: {
  locale: Locale
  requestedRunID: string | null
  onClearRequestedRun: () => void
}) {
  const api = useMemo(() => createDesktopTaskCenterApi(), [])

  return (
    <DesktopWebViewShell locale={locale}>
      <DesktopPageContent>
        <TaskCenterView
          api={api}
          subscribeEvents={subscribeDesktopTaskEvents}
          hidePageHeader
          requestedRunID={requestedRunID}
          onClearRequestedRun={onClearRequestedRun}
        />
      </DesktopPageContent>
    </DesktopWebViewShell>
  )
}
