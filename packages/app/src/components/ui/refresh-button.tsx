import { useState } from "react"
import { RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"

// 自动轮询不改变按钮状态。手动刷新只在按钮内反馈，保留键盘焦点。
export function RefreshButton({ label, onRefresh, disabled, className }: {
  label: string
  onRefresh: () => Promise<unknown>
  disabled?: boolean
  className?: string
}) {
  const [pending, setPending] = useState(false)
  async function refresh() {
    if (pending || disabled) return
    setPending(true)
    try {
      await onRefresh()
    } finally {
      setPending(false)
    }
  }
  return (
    <Button type="button" variant="ghost" size="icon-sm" className={className}
      title={label} aria-label={label} disabled={disabled} aria-disabled={pending || disabled}
      aria-busy={pending} onClick={refresh}>
      <RefreshCw className={pending ? "motion-safe:animate-spin" : undefined} />
    </Button>
  )
}
