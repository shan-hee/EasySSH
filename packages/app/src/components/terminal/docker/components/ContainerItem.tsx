import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { useWorkspaceAction } from "@/components/ssh-workspace/use-workspace-action"
/**
 * 容器详情与操作
 */

import { useState, useMemo } from 'react'
import { cn } from '@/lib/utils'
import type {
  DockerContainer,
  DockerAction,
} from '../types'
import { STATE_COLORS, STATE_TEXT_COLORS, getComposeInfo, generateUpdateRestartCommand } from '../types'
import { ContainerActions } from './ContainerActions'
import { UpdateDialog, type UpdateInfo } from './UpdateDialog'
import { toast } from 'sonner'
import { useTranslation } from "react-i18next"
import { useTerminalStore } from '@/stores/terminal-store'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { Download, RefreshCw } from 'lucide-react'
import type { DockerApiClient } from '@/lib/api/docker'

interface ContainerItemProps {
  container: DockerContainer
  serverId: string
  sessionId: string
  dockerClient: DockerApiClient
  onRefresh: () => void
  onViewLogs: (containerId: string, name: string) => void
}

export function ContainerItem({
  container,
  serverId,
  sessionId,
  dockerClient,
  onRefresh,
  onViewLogs,
}: ContainerItemProps) {
  const { t } = useTranslation('terminal')
  const [pendingAction, setPendingAction] = useState<DockerAction | null>(null)
  const [loading, setLoading] = useState<DockerAction | null>(null)
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false)
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null)

  const can = useWorkspaceAction()
  const terminalAvailable = useTerminalStore(state => Boolean(state.getTerminal(sessionId)?.wsConnection))
  const canUpdate = can("docker.manage") && can("terminal.connect") && terminalAvailable
  const getTerminal = useTerminalStore((state) => state.getTerminal)

  // 获取显示名称（去掉前导斜杠）
  const displayName = useMemo(() => {
    const name = container.names?.[0] || container.id.slice(0, 12)
    return name.startsWith('/') ? name.slice(1) : name
  }, [container.names, container.id])

  // 获取 Compose 信息
  const composeInfo = useMemo(() => {
    return getComposeInfo(container.labels || {})
  }, [container.labels])

  // 折叠时只显示第一组端口。
  const portsInfo = useMemo(() => {
    if (!container.ports?.length) return null

    const formatted = container.ports
      .filter((p) => typeof p.publicPort === 'number')
      .slice()
      .sort((a, b) => {
        const publicA = a.publicPort ?? 0
        const publicB = b.publicPort ?? 0
        if (publicA !== publicB) return publicA - publicB
        if (a.privatePort !== b.privatePort) return a.privatePort - b.privatePort
        return a.type.localeCompare(b.type)
      })
      .map((p) => {
        const suffix = p.type && p.type !== 'tcp' ? `/${p.type}` : ''
        return `${p.publicPort}:${p.privatePort}${suffix}`
      })

    const unique = Array.from(new Set(formatted))
    if (!unique.length) return null

    const title = unique.join(', ')
    const text = unique.length > 1 ? `${unique[0]} …` : unique[0]
    return { text, title }
  }, [container.ports])

  // 处理操作
  const handleAction = async (action: DockerAction) => {
    if (loading || !can("docker.manage")) return
    setLoading(action)
    try {
      switch (action) {
        case 'start':
          await dockerClient.startContainer(serverId, container.id)
          toast.success(t('dockerToastStartSuccess'))
          break
        case 'stop':
          await dockerClient.stopContainer(serverId, container.id)
          toast.success(t('dockerToastStopSuccess'))
          break
        case 'restart':
          await dockerClient.restartContainer(serverId, container.id)
          toast.success(t('dockerToastRestartSuccess'))
          break
        case 'pause':
          await dockerClient.pauseContainer(serverId, container.id)
          toast.success(t('dockerToastPauseSuccess'))
          break
        case 'unpause':
          await dockerClient.unpauseContainer(serverId, container.id)
          toast.success(t('dockerToastUnpauseSuccess'))
          break
        case 'remove':
          await dockerClient.removeContainer(serverId, container.id)
          toast.success(t('dockerToastRemoveSuccess'))
          break
      }
      onRefresh()
    } catch (error) {
      toast.error(t('dockerToastError', { error: String(error) }))
    } finally {
      setLoading(null)
    }
  }

  // 更新镜像 - 仅拉取
  const handlePullUpdate = () => {
    setUpdateInfo({
      imageName: container.image,
      containerName: displayName,
      updateCommand: `docker pull ${container.image}`,
      mode: 'pull',
    })
    setUpdateDialogOpen(true)
  }

  // 更新并重启
  const handlePullAndRestart = () => {
    const command = generateUpdateRestartCommand(container, composeInfo)
    setUpdateInfo({
      imageName: container.image,
      containerName: displayName,
      updateCommand: command,
      mode: 'pull-restart',
      composeInfo,
    })
    setUpdateDialogOpen(true)
  }

  // 确认更新 - 发送命令到终端
  const handleConfirmUpdate = (command: string) => {
    if (!canUpdate) return
    const terminalInstance = getTerminal(sessionId)

    if (terminalInstance?.wsConnection) {
      // 发送更新命令到终端
      terminalInstance.wsConnection.sendInput(command + '\r')
      toast.success(t('dockerUpdateCommandSent'))
    } else {
      toast.error(t('dockerTerminalNotConnected'))
    }
  }

  const state = container.state

  return (
    <div role="group" aria-label={displayName} className="min-w-0 border-b px-1 py-2 last:border-b-0 hover:bg-surface-hover focus-within:bg-surface-hover motion-safe:transition-colors">
      {/* 头部：状态 + 名称 + 状态文本 */}
      <div className="flex items-center gap-2 mb-1">
        <span
          className={cn('h-2 w-2 rounded-full flex-shrink-0', STATE_COLORS[state])}
        />
        <span className="font-medium text-sm truncate flex-1" title={displayName}>
          {displayName}
        </span>
        <span
          className={cn(
            'max-w-[47%] truncate text-xs tabular-nums',
            STATE_TEXT_COLORS[state]
          )}
          title={container.status}
        >
          {container.status}
        </span>
      </div>

      {/* 镜像名称 */}
      <div className="text-xs text-muted-foreground mb-1.5 truncate pl-4" title={container.image}>
        {container.image}
      </div>

      {/* 端口映射 */}
      {portsInfo && (
        <details className="mb-1.5 pl-4 text-xs text-muted-foreground">
          <summary className="cursor-pointer">{t('systemTool_ports')} · {portsInfo.text}</summary>
          <p className="mt-1 select-text break-all font-mono">{portsInfo.title}</p>
        </details>
      )}

      {/* 操作按钮 */}
      <div className="flex flex-wrap items-center justify-end gap-1">
        {/* 更新镜像按钮 */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t("dockerCheckUpdate")}
              onClick={handlePullUpdate}
              disabled={!canUpdate || !!loading}
            >
              <Download className="h-3 w-3" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('dockerCheckUpdate')}</TooltipContent>
        </Tooltip>
        {/* 更新并重启按钮 */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t("dockerUpdateRestart")}
              onClick={handlePullAndRestart}
              disabled={!canUpdate || !!loading}
            >
              <RefreshCw className="h-3 w-3" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('dockerUpdateRestart')}</TooltipContent>
        </Tooltip>
        <ContainerActions
          state={state}
          onAction={action => {
            if (action === "start" || action === "unpause") void handleAction(action)
            else setPendingAction(action)
          }}
          onViewLogs={() => onViewLogs(container.id, displayName)}
          loading={loading}
        />
      </div>

      <ConfirmDialog
        open={pendingAction !== null}
        title={t(pendingAction === "remove" ? "dockerActionRemove" : pendingAction === "restart"
          ? "dockerActionRestart" : pendingAction === "stop" ? "dockerActionStop" : "dockerActionPause")}
        description={t(pendingAction === "remove" ? "dockerRemoveConfirm" : "dockerPauseConfirm", { name: displayName })}
        variant="destructive"
        onOpenChange={open => { if (!open) setPendingAction(null) }}
        onConfirm={() => { if (pendingAction) void handleAction(pendingAction) }}
      />

      {/* 更新弹窗 */}
      <UpdateDialog
        open={updateDialogOpen}
        onOpenChange={setUpdateDialogOpen}
        updateInfo={updateInfo}
        onConfirmUpdate={handleConfirmUpdate}
      />
    </div>
  )
}
