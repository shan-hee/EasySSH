/**
 * Docker 资源页签组件
 */

import { RefreshCw } from 'lucide-react'
import { formatBytesString } from '@/lib/format-utils'
import type { DockerSystemInfo, ContainerStats } from '../types'
import { useTranslation } from "react-i18next"
import { cn } from '@/lib/utils'
import { useMemo } from 'react'
import { Button } from '@/components/ui/button'

interface DockerOverviewProps {
  systemInfo: DockerSystemInfo | null
  stats: ContainerStats[]
  statsTruncated?: boolean
  statsLimit?: number
  runningStatsTotal?: number
  onRefresh: () => void
  isLoading?: boolean
}

export function DockerOverview({
  systemInfo,
  stats,
  statsTruncated = false,
  statsLimit = 0,
  runningStatsTotal = 0,
  onRefresh,
  isLoading = false,
}: DockerOverviewProps) {
  const { t } = useTranslation('terminal')

  // 计算总资源使用
  const resourceUsage = useMemo(() => {
    let totalCpu = 0
    let totalMemory = 0
    stats.forEach((s) => {
      totalCpu += s.cpuPercent
      totalMemory += s.memoryUsage
    })
    return { cpu: totalCpu, memory: totalMemory }
  }, [stats])

  // 获取运行中容器资源使用（直接从 stats 获取，stats 仅包含运行中容器）
  const containersWithStats = useMemo(() => {
    return stats
      .map((s) => ({
        id: s.containerId,
        name: s.name || s.containerId.slice(0, 12),
        cpu: s.cpuPercent,
        memory: s.memoryUsage,
      }))
      .sort((a, b) => b.cpu - a.cpu) // 按 CPU 使用率排序
  }, [stats])

  const facts = [
    [t(statsTruncated ? 'dockerSampledCpu' : 'dockerTotalCpu'), `${resourceUsage.cpu.toFixed(1)}%`],
    [t(statsTruncated ? 'dockerSampledMemory' : 'dockerTotalMemory'), formatBytesString(resourceUsage.memory, 1)],
    [t('dockerVersion'), systemInfo?.serverVersion || '—'],
    [t('dockerStorageDriver'), systemInfo?.storageDriver || '—'],
  ]
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-b pb-3 text-xs">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="mt-1 break-all font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div>
        <div className="mb-2 flex items-center gap-2">
          <h3 className="text-sm font-medium">{t('dockerResourcesTitle')}</h3>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("common:refresh")}
            className="ml-auto size-7"
            onClick={onRefresh}
            disabled={isLoading}
          >
            <RefreshCw className={cn('size-3.5', isLoading && 'animate-spin')} />
          </Button>
        </div>
        {statsTruncated && (
          <p className="mb-3 text-xs leading-5 text-muted-foreground">
            {t('dockerResourcesSampled', {
              shown: String(stats.length),
              total: String(runningStatsTotal || stats.length),
              limit: String(statsLimit || stats.length),
            })}
          </p>
        )}
        {containersWithStats.length === 0 ? (
          <div className="text-xs text-muted-foreground text-center py-4">
            {t('dockerNoRunningContainers')}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {containersWithStats.map((container) => (
              <div
                key={container.id}
                className="grid grid-cols-[minmax(0,1fr)_minmax(4rem,1fr)_auto] items-center gap-2 text-xs"
              >
                {/* 容器名称 */}
                <span
                  className="min-w-0 truncate font-medium"
                  title={container.name}
                >
                  {container.name}
                </span>

                {/* CPU 进度条 */}
                <div className="flex-1 flex items-center gap-2">
                  <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full bg-primary/60 motion-safe:transition-[width]"
                      style={{ width: `${Math.max(0, Math.min(container.cpu, 100))}%` }}
                    />
                  </div>
                  <span className="min-w-12 text-right tabular-nums text-muted-foreground">
                    {container.cpu.toFixed(1)}%
                  </span>
                </div>

                {/* 内存 */}
                <span className="w-16 text-right tabular-nums text-muted-foreground">
                  {formatBytesString(container.memory, 1)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
