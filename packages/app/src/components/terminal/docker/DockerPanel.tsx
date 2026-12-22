// The toolbar count and docked container list share one snapshot per connection.
import { ListScroll } from "@/components/ui/scroll-area"
import { useState, useCallback, useEffect, useRef } from 'react'
import { AlertCircle, RefreshCw } from 'lucide-react'
import { DockerIcon } from './components/DockerIcon'
import { Button } from '@/components/ui/button'
import { ToolHeader, type ToolDock } from "../terminal-toolbar"
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslation } from "react-i18next"
import { useMonitorStore } from '@/stores/monitor-store'
import { DockerSkeleton } from './components/DockerSkeleton'
import { ContainerList } from './components/ContainerList'
import { ImageList } from './components/ImageList'
import { DockerOverview } from './components/DockerOverview'
import { useOptionalSshWorkspace } from '@/components/ssh-workspace/ssh-workspace'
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

interface DockerPanelProps {
  serverId: string
  sessionId: string
  isConnected: boolean
  dock?: ToolDock
  target?: string
  onCountChange?: (value: string) => void
}

export function DockerPanel({ serverId, sessionId, isConnected, dock, target, onCountChange }: DockerPanelProps) {
  const { t } = useTranslation('terminal')
  const workspace = useOptionalSshWorkspace()
  const workspaceDockerClient = workspace?.adapters.apiClient?.docker
  if (!workspaceDockerClient) {
    throw new Error("DockerPanel requires a docker api adapter")
  }
  const dockerClient = workspaceDockerClient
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

  // 连接成功后立即通过 REST 拉一次容器列表，工具栏首帧数量和面板列表都以它为准。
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

  // 工具栏显示
  const runningCount =
    containersData?.containers.filter((container) => container.state === 'running').length
  const totalCount = containersData?.containers.length

  // 后续数量变化仍由监控 WS 提供信号；一旦和 REST 列表数量不同，就刷新 REST 列表。
  useEffect(() => {
    if (!isConnected || !serverId || !dockerStats?.dockerInstalled || containersLoading) {
      return
    }

    const nextSignal = `${dockerStats.containersRunning}/${dockerStats.containersTotal}`
    const currentSignal = containersData?.dockerInstalled
      ? `${runningCount ?? 0}/${totalCount ?? 0}`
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
    runningCount,
    totalCount,
    fetchContainersData,
    isConnected,
    serverId,
  ])

  const count = !isConnected || !containersData ? "--/--"
    : containersData.dockerInstalled ? `${runningCount}/${totalCount}` : "N/A"
  useEffect(() => { onCountChange?.(count) }, [count, onCountChange])
  if (dock && !dock.active) return null

  const activeData = activeTab === 'containers' ? containersData : activeTab === 'images' ? imagesData : resourcesData
  const refresh = activeTab === 'containers' ? fetchContainersData : activeTab === 'images' ? fetchImagesData : fetchResourcesData
  const refreshing = activeTab === 'containers' ? containersLoading : activeTab === 'images' ? imagesLoading : resourcesLoading
  const tabs = (
    <TabsList className="h-8 max-w-full shrink-0 justify-start overflow-x-auto rounded-lg bg-muted/50 p-0.5 [scrollbar-width:none]">
      <TabsTrigger
        value="containers"
        className="text-xs px-2 py-1 h-7 data-[state=active]:bg-background"
      >
        {t('dockerTabContainers')}{containersData ? ` (${containersData.containers.length})` : ''}
      </TabsTrigger>
      <TabsTrigger
        value="images"
        className="text-xs px-2 py-1 h-7 data-[state=active]:bg-background"
      >
        {t('dockerTabImages')}{imagesData ? ` (${imagesData.images.length})` : ''}
      </TabsTrigger>
      <TabsTrigger
        value="resources"
        className="text-xs px-2 py-1 h-7 data-[state=active]:bg-background"
      >
        {t('dockerTabResources')}
      </TabsTrigger>
    </TabsList>
  )
  return (
    <Tabs value={activeTab} onValueChange={handleTabChange} className="min-h-0 flex-1 gap-0">
      {dock ? (
        <ToolHeader title={t("dockerPanelTitle")} target={target ?? ""} dock={dock} tabs={tabs} refresh={refresh} refreshing={refreshing} />
      ) : (
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <h4 className="flex items-center gap-2 text-sm font-medium"><DockerIcon className="size-4" />{t("dockerPanelTitle")}</h4>
          {tabs}
          <Button variant="ghost" size="icon-sm" className="ml-auto" disabled={refreshing} aria-label={t("common:refresh")} onClick={refresh}>
            <RefreshCw className={refreshing ? "motion-safe:animate-spin" : undefined} />
          </Button>
        </div>
      )}
      {activeData && !activeData.dockerInstalled ? (
        <ListScroll className="flex-1 px-3">
          <DockerErrorState
            error={activeData.error}
            onRetry={refresh}
            isLoading={refreshing}
          />
        </ListScroll>
      ) : (
        <>
          {/* 容器页签 */}
          <TabsContent value="containers" className="min-h-0 px-2 pb-2 motion-safe:animate-overlay-content-in">
            <ListScroll className="h-full">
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
                />
              )}
            </ListScroll>
          </TabsContent>

          {/* 镜像页签 */}
          <TabsContent value="images" className="min-h-0 px-2 pb-2 motion-safe:animate-overlay-content-in">
            <ListScroll className="h-full">
              {imagesLoading && !imagesData ? (
                <DockerSkeleton />
              ) : imagesError && !imagesData ? (
                <DockerErrorState error={imagesError} onRetry={fetchImagesData} isLoading={imagesLoading} />
              ) : (
                <ImageList
                  images={imagesData?.images ?? []}
                  containers={containersData?.containers ?? []}
                />
              )}
            </ListScroll>
          </TabsContent>

          {/* 资源页签 */}
          <TabsContent value="resources" className="min-h-0 px-2 pb-2 motion-safe:animate-overlay-content-in">
            <ListScroll className="h-full">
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
                />
              )}
            </ListScroll>
          </TabsContent>
        </>
      )}
    </Tabs>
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
