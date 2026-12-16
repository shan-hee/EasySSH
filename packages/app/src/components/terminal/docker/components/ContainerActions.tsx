import { useWorkspaceAction } from "@/components/ssh-workspace/use-workspace-action"
import { Play, Square, RotateCcw, Pause, PlayCircle, Trash2, FileText, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { ContainerState, DockerAction } from "../types"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"

const tools = {
  start: [Play, "dockerActionStart"],
  unpause: [PlayCircle, "dockerActionUnpause"],
  pause: [Pause, "dockerActionPause"],
  stop: [Square, "dockerActionStop"],
  restart: [RotateCcw, "dockerActionRestart"],
  logs: [FileText, "dockerActionLogs"],
  remove: [Trash2, "dockerActionRemove"],
} as const

interface ContainerActionsProps {
  state: ContainerState
  onAction: (action: DockerAction) => void
  onViewLogs: () => void
  loading?: DockerAction | null
  size?: 'sm' | 'default'
}

export function ContainerActions({
  state,
  onAction,
  onViewLogs,
  loading,
  size = 'sm',
}: ContainerActionsProps) {
  const { t } = useTranslation('terminal')
  const can = useWorkspaceAction()
  const stopped = state === "exited" || state === "created" || state === "dead"
  const active = state === "running" || state === "paused"
  const actions: (DockerAction | "logs")[] = []
  if (stopped) actions.push("start")
  if (active) actions.push(state === "paused" ? "unpause" : "pause")
  if (active || state === "restarting") actions.push("stop")
  if (active) actions.push("restart")
  actions.push("logs")
  if (stopped) actions.push("remove")

  return (
    <div className="flex flex-wrap items-center gap-1">
      {actions.map(action => {
        const [Icon, label] = tools[action]
        return (
          <Tooltip key={action}>
            <TooltipTrigger asChild>
              <Button
                type="button" variant="ghost" size={size === "sm" ? "icon-sm" : "icon"}
                className={cn(size === "sm" && "size-7", action === "remove" && "text-negative hover:text-negative")}
                aria-label={t(label)}
                disabled={!!loading || !can(action === "logs" ? "docker.read" : "docker.manage")}
                onClick={() => action === "logs" ? onViewLogs() : onAction(action)}
              >
                {loading === action ? <Loader2 className="size-3.5 animate-spin" /> : <Icon className="size-3.5" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t(label)}</TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}
