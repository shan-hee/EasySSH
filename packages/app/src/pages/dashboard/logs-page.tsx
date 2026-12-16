
import { Navigate, useSearchParams } from "react-router-dom"

/**
 * 活动日志已合并至统一操作与审计日志页的「系统活动」标签，保留路由跳转以兼容历史书签与深链。
 */
export default function LogsPage() {
  const [searchParams] = useSearchParams()
  const next = new URLSearchParams(searchParams)
  next.set("tab", "activity")
  return <Navigate to={`/dashboard/operation-logs?${next.toString()}`} replace />
}
