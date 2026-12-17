
import { RollingNumber } from "@/components/motion/rolling-number"
import { useMemo } from "react"
import { Globe, Monitor, Server, Wifi } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useTranslation } from "react-i18next"
import { useSystemConfig } from "@/contexts/system-config-context"
import { useTerminalStore } from "@/stores/terminal-store"

interface NetworkNode {
  name: string
  latency: number | null
  icon?: "monitor" | "wifi" | "server"
}

interface NetworkLatencyPopoverProps {
  sessionId: string
}

/**
 * 网络延迟展示组件
 *
 * 从当前终端 WebSocket 获取链路延迟数据。
 * 这里不再使用监控采集耗时，避免把远端命令执行时间误判为网络 RTT。
 */
export function NetworkLatencyPopover({ sessionId }: NetworkLatencyPopoverProps) {
  const { t } = useTranslation("terminal")
  const { config } = useSystemConfig()
  const latencyData = useTerminalStore((state) => state.terminals.get(sessionId)?.latency)

  // 计算综合网络延迟和节点拓扑
  const { currentLatency, currentLatencyLowerBound, nodes } = useMemo(() => {
    const localLatency =
      latencyData?.terminalWsLatencySmoothedMs ??
      latencyData?.terminalWsLatencyMs ??
      null
    const sshLatency = latencyData?.terminalSshLatencyMs ?? null
    const total =
      localLatency !== null && sshLatency !== null
        ? localLatency + sshLatency
        : null
    const lowerBound = [localLatency, sshLatency].reduce<number | null>(
      (sum, latency) => latency === null ? sum : (sum ?? 0) + latency,
      null
    )

    const networkNodes: NetworkNode[] = [
      { name: t("latencyNodeLocal"), latency: null, icon: "monitor" },
      {
        name: config?.system_name || "EasySSH",
        latency: localLatency,
        icon: "wifi",
      },
      { name: t("latencyNodeServer"), latency: sshLatency, icon: "server" },
    ]

    return {
      currentLatency: total,
      currentLatencyLowerBound: total === null ? lowerBound : null,
      nodes: networkNodes,
    }
    // t 和 config 只影响展示文案，不影响数值
  }, [
    latencyData?.terminalWsLatencyMs,
    latencyData?.terminalWsLatencySmoothedMs,
    latencyData?.terminalSshLatencyMs,
    t,
    config?.system_name,
  ])
  // 获取节点图标
  const getNodeIcon = (icon?: string) => {
    const iconClass = "h-3.5 w-3.5"
    switch (icon) {
      case "monitor":
        return <Monitor className={iconClass} />
      case "wifi":
        return <Wifi className={iconClass} />
      case "server":
        return <Server className={iconClass} />
      default:
        return <Globe className={iconClass} />
    }
  }
  // 根据延迟判断状态和颜色
  const getLatencyStatus = (latency: number | null) => {
    if (latency === null) return {
      textColor: "text-muted-foreground",
      label: t("latencyStatusUnknown"),
    }
    if (latency < 50) return {
      textColor: "text-status-connected",
      label: t("latencyStatusExcellent"),
    }
    if (latency < 100) return {
      textColor: "text-status-warning",
      label: t("latencyStatusGood"),
    }
    return {
      textColor: "text-status-danger",
      label: t("latencyStatusSlow"),
    }
  }

  const status = getLatencyStatus(currentLatency)
  const formatLatency = (latency: number | null) =>
    latency === null ? t("latencyStatusUnknown") : `${Math.round(latency * 10) / 10} ms`
  const formatTotalLatency = () => {
    if (currentLatency !== null) {
      return formatLatency(currentLatency)
    }
    if (currentLatencyLowerBound !== null) {
      return `≥ ${currentLatencyLowerBound} ms`
    }
    return t("latencyStatusUnknown")
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-6 rounded-md transition-colors flex items-center gap-1 px-1.5 has-[>svg]:px-1.5 text-foreground hover:bg-accent hover:text-accent-foreground"
          aria-label={`${t("latencyAriaLabel")} · ${formatTotalLatency()}`}
          title={`${t("latencyTitle")} · ${status.label}`}
        >
          <Globe className="size-3.5 shrink-0" />
          <div className="flex flex-col items-start leading-none text-left min-w-[2rem]">
            <span className="text-[9px] leading-[10px] uppercase font-semibold text-muted-foreground">
              RTT
            </span>
            <span className={`text-[11px] leading-3 tabular-nums font-medium ${status.textColor}`}>
              <RollingNumber key={sessionId} value={formatTotalLatency()} />
            </span>
          </div>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-96 max-w-[calc(100vw-1.5rem)] p-4"
        align="center"
        sideOffset={8}
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="text-sm font-medium">{t("latencyTitle")}</h4>
            <span className={`${status.textColor} text-xs tabular-nums`}>
              {currentLatency !== null && `${status.label} · `}<RollingNumber key={sessionId} value={formatTotalLatency()} />
            </span>
          </div>
          <ol className="divide-y border-y">
            {nodes.map((node, index) => {
              const segment = node.latency
              return (
                <li key={node.icon} className="flex items-center gap-2 py-2 text-xs">
                  {getNodeIcon(node.icon)}
                  <span className="min-w-0 flex-1 break-all">{node.name}</span>
                  {index > 0 && (
                    <span className={`${getLatencyStatus(segment).textColor} tabular-nums`}>
                      <RollingNumber key={sessionId} value={formatLatency(segment)} />
                    </span>
                  )}
                </li>
              )
            })}
          </ol>
        </div>
      </PopoverContent>
    </Popover>
  )
}
