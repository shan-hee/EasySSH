import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { useWorkspaceAction } from "@/components/ssh-workspace/use-workspace-action"
import { useState, useMemo } from "react"
import { cn } from "@/lib/utils"
import type { DockerContainer, DockerAction } from "../types"
import { STATE_COLORS, STATE_TEXT_COLORS, getComposeInfo, generateUpdateRestartCommand } from "../types"
import { ContainerActions } from "./ContainerActions"
import { UpdateDialog, type UpdateInfo } from "./UpdateDialog"
import { toast } from "sonner"
import { useTranslation } from "react-i18next"
import { useTerminalStore } from "@/stores/terminal-store"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { DockerApiClient } from "@/lib/api/docker"

interface ContainerItemProps {
  container: DockerContainer
  serverId: string
  sessionId: string
  dockerClient: DockerApiClient
  onRefresh: () => void
  onViewLogs: (containerId: string, name: string) => void
}

function escapeForDoubleQuotes(value: string): string {
  return value.replace(/([\\$"`])/g, "\\$1")
}

function shortenImage(image: string): string {
  // Trim common registry prefixes for compact side-panel display while keeping full value in tooltip.
  return image.replace(/^(docker\.io\/library\/|docker\.io\/|ghcr\.io\/|registry\.k8s\.io\/)/, "")
}

export function ContainerItem({
  container,
  serverId,
  sessionId,
  dockerClient,
  onRefresh,
  onViewLogs,
}: ContainerItemProps) {
  const { t } = useTranslation("terminal")
  const [pendingAction, setPendingAction] = useState<DockerAction | null>(null)
  const [loading, setLoading] = useState<DockerAction | null>(null)
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false)
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null)

  const can = useWorkspaceAction()
  const terminalAvailable = useTerminalStore(state => Boolean(state.getTerminal(sessionId)?.wsConnection))
  const canTerminal = can("terminal.connect") && terminalAvailable
  const getTerminal = useTerminalStore(state => state.getTerminal)

  const displayName = useMemo(() => {
    const name = container.names?.[0] || container.id.slice(0, 12)
    return name.startsWith("/") ? name.slice(1) : name
  }, [container.names, container.id])

  const composeInfo = useMemo(() => getComposeInfo(container.labels || {}), [container.labels])

  const portsInfo = useMemo(() => {
    if (!container.ports?.length) return null
    const formatted = container.ports
      .filter(p => typeof p.publicPort === "number")
      .slice()
      .sort((a, b) => {
        const publicA = a.publicPort ?? 0
        const publicB = b.publicPort ?? 0
        if (publicA !== publicB) return publicA - publicB
        if (a.privatePort !== b.privatePort) return a.privatePort - b.privatePort
        return a.type.localeCompare(b.type)
      })
      .map(p => {
        const suffix = p.type && p.type !== "tcp" ? `/${p.type}` : ""
        return `${p.publicPort}:${p.privatePort}${suffix}`
      })
    const unique = Array.from(new Set(formatted))
    if (!unique.length) return null
    return {
      first: unique[0],
      extra: unique.length - 1,
      all: unique.join(", "),
    }
  }, [container.ports])

  const sendToTerminal = (command: string, toastMessage: string) => {
    if (!canTerminal) {
      toast.error(t("dockerTerminalNotConnected"))
      return
    }
    const terminalInstance = getTerminal(sessionId)
    if (terminalInstance?.wsConnection) {
      terminalInstance.wsConnection.sendInput(command + "\r")
      toast.success(toastMessage)
    } else {
      toast.error(t("dockerTerminalNotConnected"))
    }
  }

  const copyText = (value: string, label: string) => {
    void navigator.clipboard?.writeText(value).then(
      () => toast.success(t("dockerCopied", { label })),
      () => toast.error(t("dockerCopyFailed")),
    )
  }

  const handleAction = async (action: DockerAction) => {
    if (loading || !can("docker.manage")) return
    setLoading(action)
    try {
      switch (action) {
        case "start":
          await dockerClient.startContainer(serverId, container.id)
          toast.success(t("dockerToastStartSuccess"))
          break
        case "stop":
          await dockerClient.stopContainer(serverId, container.id)
          toast.success(t("dockerToastStopSuccess"))
          break
        case "restart":
          await dockerClient.restartContainer(serverId, container.id)
          toast.success(t("dockerToastRestartSuccess"))
          break
        case "pause":
          await dockerClient.pauseContainer(serverId, container.id)
          toast.success(t("dockerToastPauseSuccess"))
          break
        case "unpause":
          await dockerClient.unpauseContainer(serverId, container.id)
          toast.success(t("dockerToastUnpauseSuccess"))
          break
        case "remove":
          await dockerClient.removeContainer(serverId, container.id)
          toast.success(t("dockerToastRemoveSuccess"))
          break
      }
      onRefresh()
    } catch (error) {
      toast.error(t("dockerToastError", { error: String(error) }))
    } finally {
      setLoading(null)
    }
  }

  const handlePullUpdate = () => {
    setUpdateInfo({
      imageName: container.image,
      containerName: displayName,
      updateCommand: `docker pull ${container.image}`,
      mode: "pull",
    })
    setUpdateDialogOpen(true)
  }

  const handlePullAndRestart = () => {
    const command = generateUpdateRestartCommand(container, composeInfo)
    setUpdateInfo({
      imageName: container.image,
      containerName: displayName,
      updateCommand: command,
      mode: "pull-restart",
      composeInfo,
    })
    setUpdateDialogOpen(true)
  }

  const handleConfirmUpdate = (command: string) => {
    if (!can("docker.manage")) return
    sendToTerminal(command, t("dockerUpdateCommandSent"))
  }

  const handleExecShell = () => {
    if (!can("docker.manage")) return
    const safeName = escapeForDoubleQuotes(displayName)
    sendToTerminal(
      `docker exec -it "${safeName}" sh -c 'command -v bash >/dev/null 2>&1 && exec bash || exec sh'`,
      t("dockerExecCommandSent", { name: displayName }),
    )
  }

  const handleFollowLogs = () => {
    if (!can("docker.read")) return
    const safeName = escapeForDoubleQuotes(displayName)
    sendToTerminal(
      `docker logs -f --tail 100 "${safeName}"`,
      t("dockerFollowLogsCommandSent", { name: displayName }),
    )
  }

  const state = container.state
  const confirmDescription = pendingAction === "remove"
    ? t("dockerRemoveConfirm", { name: displayName })
    : pendingAction === "stop"
      ? t("dockerStopConfirm", { name: displayName })
      : pendingAction === "restart"
        ? t("dockerRestartConfirm", { name: displayName })
        : t("dockerPauseConfirm", { name: displayName })

  return (
    <div
      role="group"
      aria-label={displayName}
      className="min-w-0 border-b border-border/60 px-1.5 py-1.5 last:border-b-0 hover:bg-surface-hover focus-within:bg-surface-hover motion-safe:transition-colors"
    >
      {/* Row 1: status dot + container name + compact status */}
      <div className="flex items-center gap-1.5">
        <span className={cn("size-1.5 shrink-0 rounded-full", STATE_COLORS[state])} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium leading-tight" title={displayName}>
          {displayName}
        </span>
        <span
          className={cn("max-w-[44%] shrink-0 truncate text-[11px] tabular-nums", STATE_TEXT_COLORS[state])}
          title={container.status}
        >
          {container.status}
        </span>
      </div>

      {/* Row 2: compact image + port chip + high-frequency actions + labeled more menu */}
      <div className="mt-0.5 flex items-center gap-1.5 pl-3">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className="min-w-0 truncate font-mono" title={container.image}>
            {shortenImage(container.image)}
          </span>
          {portsInfo && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => copyText(portsInfo.all, t("systemTool_ports"))}
                  className="shrink-0 rounded bg-muted/80 px-1 py-px font-mono text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  {portsInfo.first}
                  {portsInfo.extra > 0 ? ` +${portsInfo.extra}` : ""}
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="max-w-xs break-all font-mono text-xs">
                {portsInfo.all}
              </TooltipContent>
            </Tooltip>
          )}
        </div>

        <ContainerActions
          state={state}
          loading={loading}
          canTerminal={canTerminal}
          hasPorts={Boolean(portsInfo)}
          onAction={action => {
            if (action === "start" || action === "unpause") void handleAction(action)
            else setPendingAction(action)
          }}
          onViewLogs={() => onViewLogs(container.id, displayName)}
          onFollowLogs={handleFollowLogs}
          onExecShell={handleExecShell}
          onPullUpdate={handlePullUpdate}
          onPullAndRestart={handlePullAndRestart}
          onCopyName={() => copyText(displayName, t("dockerCopyNameLabel"))}
          onCopyImage={() => copyText(container.image, t("dockerImageName"))}
          onCopyPorts={portsInfo ? () => copyText(portsInfo.all, t("systemTool_ports")) : undefined}
        />
      </div>

      <ConfirmDialog
        open={pendingAction !== null}
        title={t(
          pendingAction === "remove"
            ? "dockerActionRemove"
            : pendingAction === "restart"
              ? "dockerActionRestart"
              : pendingAction === "stop"
                ? "dockerActionStop"
                : "dockerActionPause",
        )}
        description={confirmDescription}
        variant={pendingAction === "remove" || pendingAction === "stop" ? "destructive" : "default"}
        onOpenChange={open => { if (!open) setPendingAction(null) }}
        onConfirm={() => { if (pendingAction) void handleAction(pendingAction) }}
      />

      <UpdateDialog
        open={updateDialogOpen}
        onOpenChange={setUpdateDialogOpen}
        updateInfo={updateInfo}
        onConfirmUpdate={handleConfirmUpdate}
      />
    </div>
  )
}
