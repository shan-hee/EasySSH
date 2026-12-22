import { useTranslation } from "react-i18next"
import { ShieldAlert } from "lucide-react"
import { Button } from "@easyssh/app/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@easyssh/app/components/ui/tooltip"
import { RollingNumber } from "@easyssh/app/components/motion/rolling-number"
import { useOptionalDesktopMCPApprovals } from "./mcp-approval-context"

/** Shown in the desktop titlebar only when MCP approvals are waiting for a decision. */
export function DesktopMCPApprovalIndicator() {
  const { t } = useTranslation("desktop")
  const approvals = useOptionalDesktopMCPApprovals()
  const count = approvals?.pendingCount ?? 0

  if (!approvals || count <= 0) return null

  const tooltip = t("mcpPendingApprovalsTooltip", { count })

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-[30px] gap-1.5 rounded-md bg-caution/12 px-2 text-xs font-medium text-caution hover:bg-caution/20 hover:text-caution [--wails-draggable:no-drag]"
          aria-label={tooltip}
          onClick={() => approvals.openApprovals()}
        >
          <ShieldAlert className="size-3.5 shrink-0" />
          <span className="tabular-nums">
            <RollingNumber value={count} />
          </span>
          <span className="hidden sm:inline">{t("mcpPendingApprovalsLabel", { count }).replace(/^\d+\s*/, "")}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{tooltip}</TooltipContent>
    </Tooltip>
  )
}
