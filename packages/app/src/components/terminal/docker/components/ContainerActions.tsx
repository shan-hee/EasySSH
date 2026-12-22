import { useWorkspaceAction } from "@/components/ssh-workspace/use-workspace-action"
import {
  Copy,
  Download,
  FileText,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Square,
  Terminal,
  Trash2,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { ContainerState, DockerAction } from "../types"
import { useTranslation } from "react-i18next"

interface ContainerActionsProps {
  state: ContainerState
  loading?: DockerAction | null
  canTerminal: boolean
  hasPorts?: boolean
  onAction: (action: DockerAction) => void
  onViewLogs: () => void
  onFollowLogs: () => void
  onExecShell: () => void
  onPullUpdate: () => void
  onPullAndRestart: () => void
  onCopyName: () => void
  onCopyImage: () => void
  onCopyPorts?: () => void
}

export function ContainerActions({
  state,
  loading,
  canTerminal,
  hasPorts = false,
  onAction,
  onViewLogs,
  onFollowLogs,
  onExecShell,
  onPullUpdate,
  onPullAndRestart,
  onCopyName,
  onCopyImage,
  onCopyPorts,
}: ContainerActionsProps) {
  const { t } = useTranslation("terminal")
  const can = useWorkspaceAction()
  const canRead = can("docker.read")
  const canManage = can("docker.manage")

  const stopped = state === "exited" || state === "created" || state === "dead"
  const running = state === "running"
  const paused = state === "paused"
  const active = running || paused

  const primaryAction: DockerAction = stopped ? "start" : paused ? "unpause" : "restart"
  const PrimaryIcon = stopped ? Play : paused ? PlayCircle : RotateCcw
  const primaryLabel = stopped
    ? t("dockerActionStart")
    : paused
      ? t("dockerActionUnpause")
      : t("dockerActionRestart")

  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {running && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="size-6 text-muted-foreground hover:text-foreground"
              aria-label={t("dockerActionExec")}
              disabled={!!loading || !canManage || !canTerminal}
              onClick={onExecShell}
            >
              <Terminal className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t("dockerActionExec")}</TooltipContent>
        </Tooltip>
      )}

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-6 text-muted-foreground hover:text-foreground"
            aria-label={t("dockerActionLogs")}
            disabled={!!loading || !canRead}
            onClick={onViewLogs}
          >
            <FileText className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t("dockerActionLogs")}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-6 text-muted-foreground hover:text-foreground"
            aria-label={primaryLabel}
            disabled={!!loading || !canManage}
            onClick={() => onAction(primaryAction)}
          >
            {loading === primaryAction ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <PrimaryIcon className="size-3.5" />
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{primaryLabel}</TooltipContent>
      </Tooltip>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-6 text-muted-foreground hover:text-foreground"
            aria-label={t("dockerMoreActions")}
            disabled={!!loading}
          >
            {loading && loading !== primaryAction ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <MoreHorizontal className="size-3.5" />
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {running && (
            <DropdownMenuItem disabled={!canManage || !canTerminal} onSelect={onExecShell}>
              <Terminal className="size-3.5" />
              {t("dockerActionExec")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem disabled={!canRead || !canTerminal} onSelect={onFollowLogs}>
            <ScrollText className="size-3.5" />
            {t("dockerActionFollowLogs")}
          </DropdownMenuItem>

          <DropdownMenuSeparator />

          {running && (
            <DropdownMenuItem disabled={!canManage} onSelect={() => onAction("pause")}>
              <Pause className="size-3.5" />
              {t("dockerActionPause")}
            </DropdownMenuItem>
          )}
          {(active || state === "restarting") && (
            <DropdownMenuItem disabled={!canManage} onSelect={() => onAction("stop")}>
              <Square className="size-3.5" />
              {t("dockerActionStop")}
            </DropdownMenuItem>
          )}
          {paused && (
            <DropdownMenuItem disabled={!canManage} onSelect={() => onAction("restart")}>
              <RotateCcw className="size-3.5" />
              {t("dockerActionRestart")}
            </DropdownMenuItem>
          )}

          <DropdownMenuItem disabled={!canManage || !canTerminal} onSelect={onPullUpdate}>
            <Download className="size-3.5" />
            {t("dockerCheckUpdate")}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!canManage || !canTerminal} onSelect={onPullAndRestart}>
            <RefreshCw className="size-3.5" />
            {t("dockerUpdateRestart")}
          </DropdownMenuItem>

          <DropdownMenuSeparator />

          <DropdownMenuItem onSelect={onCopyName}>
            <Copy className="size-3.5" />
            {t("dockerCopyName")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onCopyImage}>
            <Copy className="size-3.5" />
            {t("dockerCopyImage")}
          </DropdownMenuItem>
          {hasPorts && onCopyPorts && (
            <DropdownMenuItem onSelect={onCopyPorts}>
              <Copy className="size-3.5" />
              {t("dockerCopyPorts")}
            </DropdownMenuItem>
          )}

          {stopped && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                disabled={!canManage}
                onSelect={() => onAction("remove")}
              >
                <Trash2 className="size-3.5" />
                {t("dockerActionRemove")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
