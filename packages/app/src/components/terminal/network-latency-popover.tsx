
import { RollingNumber } from "@/components/motion/rolling-number"
import { useMemo } from "react"
import { Globe, Monitor, Server, Wifi } from "lucide-react"
import { Popover } from "@/components/ui/popover"
import { ToolMetric, ToolSurface, ToolTrigger, type ToolSlot } from "./terminal-toolbar"
import { useTranslation } from "react-i18next"
import { useSystemConfig } from "@/contexts/system-config-context"
import { useTerminalStore } from "@/stores/terminal-store"

interface NetworkNode {
  name: string
  latency: number | null
  icon?: "monitor" | "wifi" | "server"
}

interface NetworkLatencyPopoverProps {
  slot: ToolSlot
  sessionId: string
}

/**
 * 网络延迟展示组件
 *
 * 从当前终端 WebSocket 获取链路延迟数据。
 * 这里不再使用监控采集耗时，避免把远端命令执行时间误判为网络 RTT。
 */
export function NetworkLatencyPopover({ sessionId, slot }: NetworkLatencyPopoverProps) {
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
      return `≥ ${formatLatency(currentLatencyLowerBound)}`
    }
    return t("latencyStatusUnknown")
  }

  return (
    <Popover open={slot.open} onOpenChange={slot.onOpenChange}>
      <ToolTrigger slot={slot} label={`${t("latencyTitle")} · ${formatTotalLatency()} · ${status.label}`}
        detail={<ToolMetric label="RTT" value={formatTotalLatency()} color={status.textColor} />}>
        <Globe />
      </ToolTrigger>
      <ToolSurface align="center" aria-label={t("latencyTitle")} className="w-[24rem] overflow-y-auto p-4">
        <h4 className="flex items-baseline justify-center gap-2 text-sm font-medium">
          {t("latencyTitle")}
          <span className={status.textColor}><RollingNumber value={formatTotalLatency()} /></span>
        </h4>
        <ol className="mt-5 grid grid-cols-[1fr_1.25fr_1fr_1.25fr_1fr] text-center text-xs">
          {nodes.map((node, index) => (
            <li key={node.icon} className="contents">
              {index > 0 && (
                <div className="min-w-0 pt-2">
                  <div className="mb-2 h-px bg-border" />
                  <span className={`block tabular-nums ${getLatencyStatus(node.latency).textColor}`}>
                    <RollingNumber value={formatLatency(node.latency)} />
                  </span>
                </div>
              )}
              <div className="flex min-w-0 flex-col items-center gap-2">
                {getNodeIcon(node.icon)}
                <span className="w-full truncate text-muted-foreground" title={node.name}>{node.name}</span>
              </div>
            </li>
          ))}
        </ol>
      </ToolSurface>
    </Popover>
  )
}
