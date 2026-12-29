import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import { BookOpen, ExternalLink, RefreshCw } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Streamdown } from "streamdown"
import { Popover } from "@/components/ui/popover"
import { Button } from "@/components/ui/button"
import { ToolSurface, ToolTrigger, type ToolSlot } from "./terminal-toolbar"
import type { WorkspaceOpsContextApi, WorkspaceOpsContextItem } from "@/lib/session/workspace"
import { cn } from "@/lib/utils"

const SCOPE_ORDER: Record<WorkspaceOpsContextItem["scope_type"], number> = {
  server: 0,
  group: 1,
  global: 2,
}

function stripMarkers(content: string): string {
  return content
    .replace(/<!--\s*ops-context:auto-facts:(?:start|end)\s*-->\n?/g, "")
    .trim()
}

export function TerminalOpsContextPopover({
  slot,
  serverId,
  serverLabel,
  opsContext,
}: {
  slot: ToolSlot
  serverId: string
  serverLabel: string
  opsContext: WorkspaceOpsContextApi
}) {
  const { t } = useTranslation("terminal")
  const query = useQuery({
    queryKey: ["ops-context", "server", serverId],
    queryFn: () => opsContext.getForServer(serverId),
    enabled: slot.open && Boolean(serverId),
    staleTime: 30_000,
    retry: 1,
  })

  const layers = useMemo(() => {
    return [...(query.data?.items ?? [])]
      .filter((item) => item.content_markdown.trim().length > 0)
      .sort((a, b) => SCOPE_ORDER[a.scope_type] - SCOPE_ORDER[b.scope_type])
  }, [query.data?.items])

  const openEditor = () => {
    slot.onOpenChange(false)
    opsContext.openManager?.(serverId)
  }

  return (
    <Popover open={slot.open} onOpenChange={slot.onOpenChange}>
      <ToolTrigger slot={slot} label={t("opsContextTitle")}>
        <BookOpen />
      </ToolTrigger>
      <ToolSurface align="end" aria-label={t("opsContextTitle")} className="w-[28rem] p-0">
        <div className="flex items-center justify-between gap-2 border-b border-divider px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <BookOpen className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <h4 className="truncate text-sm font-medium">{t("opsContextTitle")}</h4>
              {serverLabel && <p className="truncate text-xs text-muted-foreground">{serverLabel}</p>}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={query.isFetching}
              title={t("common:refresh")}
              aria-label={t("common:refresh")}
              onClick={() => void query.refetch()}
            >
              <RefreshCw className={cn("size-3.5", query.isFetching && "motion-safe:animate-spin")} />
            </Button>
            {opsContext.openManager && (
              <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={openEditor}>
                <ExternalLink className="size-3" />
                {t("opsContextManage")}
              </Button>
            )}
          </div>
        </div>

        <div className="scrollbar-custom max-h-[min(28rem,calc(100dvh-10rem))] overflow-y-auto overscroll-contain px-3.5 py-3 text-sm">
          {query.isPending ? (
            <p className="py-6 text-center text-xs text-muted-foreground">{t("opsContextLoading")}</p>
          ) : query.isError ? (
            <div className="flex flex-col items-center gap-2 py-6 text-xs text-muted-foreground">
              <span>{t("opsContextLoadFailed")}</span>
              <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => void query.refetch()}>
                {t("opsContextRetry")}
              </Button>
            </div>
          ) : layers.length === 0 ? (
            <div className="flex flex-col items-center gap-2.5 py-6 text-center text-xs text-muted-foreground">
              <p>{t("opsContextEmpty")}</p>
              {opsContext.openManager && (
                <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={openEditor}>
                  {t("opsContextCreate")}
                </Button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-divider">
              {layers.map((layer) => (
                <section key={layer.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">
                      {t(layer.scope_type === "global" ? "opsContextScopeGlobal" : layer.scope_type === "group" ? "opsContextScopeGroup" : "opsContextScopeServer")}
                    </span>
                    <span className="tabular-nums">v{layer.version}</span>
                  </div>
                  <Streamdown
                    mode="static"
                    rehypePlugins={[]}
                    components={{
                      img: ({ alt }) => <span>{alt}</span>,
                      a: ({ children }) => <span>{children}</span>,
                    }}
                    className="space-y-1.5 text-xs leading-5 [overflow-wrap:anywhere] [&_:is(h1,h2,h3,h4)]:mt-3 [&_:is(h1,h2,h3,h4)]:text-xs [&_:is(h1,h2,h3,h4)]:font-medium"
                  >
                    {stripMarkers(layer.content_markdown)}
                  </Streamdown>
                </section>
              ))}
            </div>
          )}
        </div>
      </ToolSurface>
    </Popover>
  )
}
