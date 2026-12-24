import { useMemo } from "react"
import { Check, Copy } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard"
import { parseUnifiedDiffLines } from "@/lib/ai-mcp-preview"
import { cn } from "@/lib/utils"

export function UnifiedDiffView({
  diff,
  title,
  copyLabel = "Copy diff",
  copyFailedLabel = "Copy failed",
  emptyLabel = "No differences",
  maxHeightClassName = "max-h-72",
  className,
}: {
  diff: string
  title?: string
  copyLabel?: string
  copyFailedLabel?: string
  emptyLabel?: string
  maxHeightClassName?: string
  className?: string
}) {
  const { isCopied, copyToClipboard } = useCopyToClipboard({ copiedDuration: 1500 })
  const lines = useMemo(() => parseUnifiedDiffLines(diff), [diff])

  if (!lines.length) {
    return (
      <div className={cn("rounded-md bg-surface-hover px-3 py-2 text-xs text-muted-foreground", className)}>
        {emptyLabel}
      </div>
    )
  }

  return (
    <section className={cn("space-y-1.5", className)}>
      {title ? (
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-medium text-foreground">{title}</h4>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-7"
            aria-label={copyLabel}
            title={copyLabel}
            onClick={() => {
              void copyToClipboard(diff).catch(() => toast.error(copyFailedLabel))
            }}
          >
            {isCopied ? <Check className="size-3.5 text-positive" /> : <Copy className="size-3.5" />}
          </Button>
        </div>
      ) : null}
      <div
        tabIndex={0}
        className={cn(
          "scrollbar-custom overflow-auto rounded-md border border-divider bg-surface-hover font-mono text-xs leading-5",
          maxHeightClassName,
        )}
      >
        <div className="min-w-fit py-1">
          {lines.map((line, index) => (
            <div
              key={index}
              className={cn(
                "grid grid-cols-[2.5rem_2.5rem_minmax(0,1fr)] gap-2 px-2.5 py-0.5 whitespace-pre",
                line.kind === "add" && "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
                line.kind === "remove" && "bg-destructive/12 text-destructive",
                line.kind === "header" && "bg-muted/70 text-muted-foreground",
              )}
            >
              <span className="select-none text-right text-[11px] tabular-nums text-muted-foreground/70">
                {line.oldLine ?? ""}
              </span>
              <span className="select-none text-right text-[11px] tabular-nums text-muted-foreground/70">
                {line.newLine ?? ""}
              </span>
              <span className="break-all whitespace-pre-wrap">{line.text}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
