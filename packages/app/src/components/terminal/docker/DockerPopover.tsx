/**
 * Docker 管理弹窗组件
 * - 工具栏统计：连接成功后通过 REST 容器列表首刷
 * - 弹窗详情：复用容器列表缓存，打开弹窗只控制显示隐藏
 * - 后续同步：监控 WebSocket 仅作为数量变化信号，触发 REST 刷新
 * - 数据缓存：关闭弹窗后保留数据，再次打开显示缓存
 */

import { ListScroll } from "@/components/ui/scroll-area"
import { useState, useCallback, useEffect, useRef } from 'react'
import { AlertCircle } from 'lucide-react'
import { DockerIcon } from './components/DockerIcon'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslation } from "react-i18next"
import { useMonitorStore } from '@/stores/monitor-store'
import { DockerSkeleton } from './components/DockerSkeleton'
import { ContainerList } from './components/ContainerList'
import { ImageList } from './components/ImageList'
import { DockerOverview } from './components/DockerOverview'
import { cn } from '@/lib/utils'
import { useOptionalSshWorkspace } from '@/components/ssh-workspace/ssh-workspace'
import type { DockerApiClient } from '@/lib/api/docker'
import type {
  DockerContainer,
  DockerImage,
  ContainerStats,
  DockerSystemInfo,
} from './types'

// 页签类型
type TabValue = 'containers' | 'images' | 'resources'

// 容器页签数据
interface ContainersTabData {
  containers: DockerContainer[]
  dockerInstalled: boolean
  error?: string
}

// 镜像页签数据
interface ImagesTabData {
  images: DockerImage[]
  dockerInstalled: boolean
  error?: string
}

// 资源页签数据
interface ResourcesTabData {
  stats: ContainerStats[]
  systemInfo: DockerSystemInfo | null
  dockerInstalled: boolean
  statsTruncated?: boolean
  statsLimit?: number
  runningStatsTotal?: number
  error?: string
}

interface DockerPopoverProps {
  serverId: string
  sessionId: string
  isConnected: boolean
  embedded?: boolean
}

export function DockerPopover({ serverId, sessionId, isConnected, embedded = false }: DockerPopoverProps) {
  const { t } = useTranslation('terminal')
  const workspace = useOptionalSshWorkspace()
  const workspaceDockerClient = workspace?.adapters.apiClient?.docker
  if (!workspaceDockerClient) {
    throw new Error("DockerPopover requires a docker api adapter")
  }
  const dockerClient = workspaceDockerClient
  const [open, setOpen] = useState(false)
  const containersFetchSeqRef = useRef(0)
  const containersFetchInFlightRef = useRef(false)
  const lastWsRefreshSignalRef = useRef<string | null>(null)

  // 从监控 Store 获取 Docker 统计（实时数据，用于工具栏显示）
  const dockerStats = useMonitorStore(
    (state) => state.metrics.get(serverId)?.docker
  )

  // 当前页签
  const [activeTab, setActiveTab] = useState<TabValue>('containers')

  // 各页签数据状态（缓存）
  const [containersData, setContainersData] = useState<ContainersTabData | null>(null)
  const [imagesData, setImagesData] = useState<ImagesTabData | null>(null)
  const [resourcesData, setResourcesData] = useState<ResourcesTabData | null>(null)

  // 各页签加载状态
  const [containersLoading, setContainersLoading] = useState(false)
  const [imagesLoading, setImagesLoading] = useState(false)
  const [resourcesLoading, setResourcesLoading] = useState(false)

  // 各页签错误状态
  const [containersError, setContainersError] = useState<string | null>(null)
  const [imagesError, setImagesError] = useState<string | null>(null)
  const [resourcesError, setResourcesError] = useState<string | null>(null)

  // 获取容器数据
  const fetchContainersData = useCallback(async () => {
    if (!serverId || !isConnected || containersFetchInFlightRef.current) {
      return
    }

    const fetchSeq = containersFetchSeqRef.current + 1
    containersFetchSeqRef.current = fetchSeq
    containersFetchInFlightRef.current = true

    setContainersLoading(true)
    setContainersError(null)
    try {
      const res = await dockerClient.listContainers(serverId)
      if (containersFetchSeqRef.current !== fetchSeq) return
      setContainersData({
        containers: res.data,
        dockerInstalled: true,
      })
    } catch (err) {
      if (containersFetchSeqRef.current !== fetchSeq) return
      const errMsg = String(err)
      if (errMsg.includes('not installed') || errMsg.includes('not found')) {
        setContainersData({ containers: [], dockerInstalled: false, error: errMsg })
      } else {
        setContainersError(errMsg)
      }
    } finally {
      if (containersFetchSeqRef.current === fetchSeq) {
        containersFetchInFlightRef.current = false
        setContainersLoading(false)
      }
    }
  }, [dockerClient, isConnected, serverId])

  // 连接成功后立即通过 REST 拉一次容器列表，工具栏首帧数量和弹窗列表都以它为准。
  useEffect(() => {
    if (!isConnected || !serverId) return

    void fetchContainersData()
  }, [fetchContainersData, isConnected, serverId])

  // 获取镜像数据
  const fetchImagesData = useCallback(async () => {
    setImagesLoading(true)
    setImagesError(null)
    try {
      const res = await dockerClient.listImages(serverId)
      setImagesData({
        images: res.data,
        dockerInstalled: true,
      })
    } catch (err) {
      const errMsg = String(err)
      if (errMsg.includes('not installed') || errMsg.includes('not found')) {
        setImagesData({ images: [], dockerInstalled: false, error: errMsg })
      } else {
        setImagesError(errMsg)
      }
    } finally {
      setImagesLoading(false)
    }
  }, [dockerClient, serverId])

  // 获取资源数据
  const fetchResourcesData = useCallback(async () => {
    setResourcesLoading(true)
    setResourcesError(null)
    try {
      const res = await dockerClient.getResources(serverId)
      setResourcesData({
        stats: res.stats,
        systemInfo: res.systemInfo,
        dockerInstalled: res.dockerInstalled,
        statsTruncated: res.statsTruncated,
        statsLimit: res.statsLimit,
        runningStatsTotal: res.runningStatsTotal,
      })
    } catch (err) {
      const errMsg = String(err)
      if (errMsg.includes('not installed') || errMsg.includes('not found')) {
        setResourcesData({
          stats: [],
          systemInfo: null,
          dockerInstalled: false,
          error: errMsg,
        })
      } else {
        setResourcesError(errMsg)
      }
    } finally {
      setResourcesLoading(false)
    }
  }, [dockerClient, serverId])

  // 页签切换处理 - 按需加载（只在首次加载）
  const handleTabChange = useCallback((value: string) => {
    const tab = value as TabValue
    setActiveTab(tab)

    // 按需加载：只有在数据不存在时才获取
    if (tab === 'containers' && !containersData && !containersLoading) {
      fetchContainersData()
    } else if (tab === 'images' && !imagesData && !imagesLoading) {
      fetchImagesData()
    } else if (tab === 'resources' && !resourcesData && !resourcesLoading) {
      fetchResourcesData()
    }
  }, [
    containersData, containersLoading, fetchContainersData,
    imagesData, imagesLoading, fetchImagesData,
    resourcesData, resourcesLoading, fetchResourcesData,
  ])

  // Docker 图标只控制显示/隐藏，数据加载由连接成功和 WS 变更信号驱动。
  const handleOpenChange = useCallback((isOpen: boolean) => {
    setOpen(isOpen)
  }, [])

  // 工具栏显示
  const fallbackRunningCount =
    containersData?.containers.filter((container) => container.state === 'running').length
  const fallbackTotalCount = containersData?.containers.length
  const hasContainerFallbackStats = containersData?.dockerInstalled === true
  const hasConfirmedUnavailable = containersData?.dockerInstalled === false
  const hasToolbarStats = hasContainerFallbackStats || hasConfirmedUnavailable
  const runningCount = fallbackRunningCount ?? 0
  const totalCount = fallbackTotalCount ?? 0
  const dockerInstalled = hasContainerFallbackStats

  // 后续数量变化仍由监控 WS 提供信号；一旦和 REST 列表数量不同，就刷新 REST 列表。
  useEffect(() => {
    if (!isConnected || !serverId || !dockerStats?.dockerInstalled || containersLoading) {
      return
    }

    const nextSignal = `${dockerStats.containersRunning}/${dockerStats.containersTotal}`
    const currentSignal = containersData?.dockerInstalled
      ? `${fallbackRunningCount ?? 0}/${fallbackTotalCount ?? 0}`
      : null

    if (nextSignal === currentSignal) {
      lastWsRefreshSignalRef.current = nextSignal
      return
    }

    if (lastWsRefreshSignalRef.current === nextSignal) {
      return
    }

    lastWsRefreshSignalRef.current = nextSignal
    void fetchContainersData()
  }, [
    containersData?.dockerInstalled,
    containersLoading,
    dockerStats?.containersRunning,
    dockerStats?.containersTotal,
    dockerStats?.dockerInstalled,
    fallbackRunningCount,
    fallbackTotalCount,
    fetchContainersData,
    isConnected,
    serverId,
  ])

  const getStatusColor = () => {
    if (!isConnected || !hasToolbarStats) return 'text-muted-foreground'
    if (!dockerInstalled) return 'text-muted-foreground'
    if (runningCount > 0) return 'text-status-connected'
    return 'text-muted-foreground'
  }

  const content = (
        <DockerPopoverContent
          activeTab={activeTab}
          onTabChange={handleTabChange}
          containersData={containersData}
          imagesData={imagesData}
          resourcesData={resourcesData}
          containersLoading={containersLoading}
          imagesLoading={imagesLoading}
          resourcesLoading={resourcesLoading}
          containersError={containersError}
          imagesError={imagesError}
          resourcesError={resourcesError}
          dockerClient={dockerClient}
          fetchContainersData={fetchContainersData}
          fetchImagesData={fetchImagesData}
          fetchResourcesData={fetchResourcesData}
          serverId={serverId}
          sessionId={sessionId}
        />
  )
  if (embedded) return content

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-6 rounded-md transition-colors flex items-center gap-1.5 px-2 has-[>svg]:px-2 text-foreground hover:bg-accent hover:text-accent-foreground"
          aria-label={t('ariaDocker')}
        >
          <DockerIcon className="size-3.5 shrink-0" />
          <div className="flex flex-col items-start leading-none text-left min-w-[3rem]">
            <span className="text-[9px] leading-[10px] uppercase font-semibold text-muted-foreground">
              DOCKER
            </span>
            <span className={cn('text-[11px] leading-3 tabular-nums font-medium', getStatusColor())}>
              {isConnected && hasToolbarStats
                ? (dockerInstalled ? `${runningCount}/${totalCount}` : 'N/A')
                : '--/--'}
            </span>
          </div>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={t("ariaDocker")}
        className="w-[480px] min-w-0 max-w-[calc(100vw-2rem)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto p-4 [overflow-wrap:anywhere]"
        align="center"
        sideOffset={8}
      >
        {content}
      </PopoverContent>
    </Popover>
  )
}

function DockerErrorState({ error, onRetry, isLoading = false }: {
  error?: string
  onRetry: () => Promise<void>
  isLoading?: boolean
}) {
  const { t } = useTranslation('terminal')
  const message = /permission denied|access denied|unauthorized|forbidden/i.test(error ?? '')
    ? 'dockerAccessDeniedHelp'
    : !error || /docker\.sock|docker daemon|not installed|not found|connect failed|connection refused/i.test(error)
      ? 'dockerUnavailableHelp'
      : 'dockerLoadFailedHelp'

  return (
    <div className="flex min-w-0 flex-col items-center justify-center gap-3 py-6 text-center">
      <AlertCircle className="h-8 w-8 shrink-0 text-muted-foreground" />
      <p role="status" className="max-w-full text-sm text-muted-foreground">{t(message)}</p>
      <Button variant="outline" size="sm" disabled={isLoading} onClick={() => { void onRetry() }}>
        {t('retry')}
      </Button>
      {error && (
        <details className="w-full min-w-0 text-left text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">{t('dockerErrorDetails')}</summary>
          <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono">
            {error}
          </pre>
        </details>
      )}
    </div>
  )
}

// 弹窗内容组件
function DockerPopoverContent({
  activeTab,
  onTabChange,
  containersData,
  imagesData,
  resourcesData,
  containersLoading,
  imagesLoading,
  resourcesLoading,
  containersError,
  imagesError,
  resourcesError,
  dockerClient,
  fetchContainersData,
  fetchImagesData,
  fetchResourcesData,
  serverId,
  sessionId,
}: {
  activeTab: TabValue
  onTabChange: (value: string) => void
  containersData: ContainersTabData | null
  imagesData: ImagesTabData | null
  resourcesData: ResourcesTabData | null
  containersLoading: boolean
  imagesLoading: boolean
  resourcesLoading: boolean
  containersError: string | null
  imagesError: string | null
  resourcesError: string | null
  dockerClient: DockerApiClient
  fetchContainersData: () => Promise<void>
  fetchImagesData: () => Promise<void>
  fetchResourcesData: () => Promise<void>
  serverId: string
  sessionId: string
}) {
  const { t } = useTranslation('terminal')

  // 检查 Docker 是否安装
  const activeData = activeTab === 'containers' ? containersData : activeTab === 'images' ? imagesData : resourcesData
  if (activeData && !activeData.dockerInstalled) {
    return (
      <DockerErrorState
        error={activeData.error}
        onRetry={activeTab === 'containers' ? fetchContainersData : activeTab === 'images' ? fetchImagesData : fetchResourcesData}
        isLoading={activeTab === 'containers' ? containersLoading : activeTab === 'images' ? imagesLoading : resourcesLoading}
      />
    )
  }

  return (
    <div className="min-w-0 space-y-4">
      {/* 标题 */}
      <div className="flex items-center">
        <h4 className="text-sm font-medium text-foreground flex items-center gap-2">
          <DockerIcon className="h-4 w-4" />
          {t('dockerPanelTitle')}
        </h4>
      </div>

      {/* 标签页 */}
      <Tabs value={activeTab} onValueChange={onTabChange} className="w-full">
        <TabsList className="w-full justify-start bg-muted/50 p-0.5 h-8">
          <TabsTrigger
            value="containers"
            className="text-xs px-2 py-1 h-7 data-[state=active]:bg-background"
          >
            {t('dockerTabContainers')} ({containersData?.containers.length ?? 0})
          </TabsTrigger>
          <TabsTrigger
            value="images"
            className="text-xs px-2 py-1 h-7 data-[state=active]:bg-background"
          >
            {t('dockerTabImages')} ({imagesData?.images.length ?? 0})
          </TabsTrigger>
          <TabsTrigger
            value="resources"
            className="text-xs px-2 py-1 h-7 data-[state=active]:bg-background"
          >
            {t('dockerTabResources')}
          </TabsTrigger>
        </TabsList>

        {/* 容器页签 */}
        <TabsContent value="containers" className="mt-3">
          <ListScroll className="max-h-[min(55dvh,24rem)]">
            {containersLoading && !containersData ? (
              <DockerSkeleton />
            ) : containersError && !containersData ? (
              <DockerErrorState error={containersError} onRetry={fetchContainersData} isLoading={containersLoading} />
            ) : (
              <ContainerList
                containers={containersData?.containers ?? []}
                serverId={serverId}
                sessionId={sessionId}
                dockerClient={dockerClient}
                onRefresh={fetchContainersData}
                isLoading={containersLoading}
              />
            )}
          </ListScroll>
        </TabsContent>

        {/* 镜像页签 */}
        <TabsContent value="images" className="mt-3">
          <ListScroll className="max-h-[min(55dvh,24rem)]">
            {imagesLoading && !imagesData ? (
              <DockerSkeleton />
            ) : imagesError && !imagesData ? (
              <DockerErrorState error={imagesError} onRetry={fetchImagesData} isLoading={imagesLoading} />
            ) : (
              <ImageList
                images={imagesData?.images ?? []}
                containers={containersData?.containers ?? []}
                onRefresh={fetchImagesData}
                isLoading={imagesLoading}
              />
            )}
          </ListScroll>
        </TabsContent>

        {/* 资源页签 */}
        <TabsContent value="resources" className="mt-3">
          <ListScroll className="max-h-[min(55dvh,24rem)]">
            {resourcesLoading && !resourcesData ? (
              <DockerSkeleton />
            ) : resourcesError && !resourcesData ? (
              <DockerErrorState error={resourcesError} onRetry={fetchResourcesData} isLoading={resourcesLoading} />
            ) : (
              <DockerOverview
                systemInfo={resourcesData?.systemInfo ?? null}
                stats={resourcesData?.stats ?? []}
                statsTruncated={resourcesData?.statsTruncated}
                statsLimit={resourcesData?.statsLimit}
                runningStatsTotal={resourcesData?.runningStatsTotal}
                onRefresh={fetchResourcesData}
                isLoading={resourcesLoading}
              />
            )}
          </ListScroll>
        </TabsContent>
      </Tabs>
    </div>
  )
}
