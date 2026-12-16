import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { SearchInput } from "@/components/ui/search-input"
import { automationApi, type MCPTool } from "@/lib/api/automation"
import { queryKeys } from "@/lib/query-keys"
import { PageLoading } from "@/components/page-loading"
import { cn } from "@/lib/utils"

type ToolCategoryKey = "servers" | "files" | "execution" | "tasks" | "other"
type ToolSafety = "readonly" | "write" | "execute" | "unknown"

const CATEGORY_ORDER: ToolCategoryKey[] = ["servers", "files", "execution", "tasks", "other"]

function classifyTool(name: string): { category: ToolCategoryKey; safety: ToolSafety } {
  switch (name) {
    case "list_servers":
    case "get_server_info":
    case "get_system_info":
      return { category: "servers", safety: "readonly" }
    case "list_directory":
    case "read_file":
      return { category: "files", safety: "readonly" }
    case "write_file":
    case "create_directory":
    case "delete_file":
      return { category: "files", safety: "write" }
    case "list_scripts":
      return { category: "execution", safety: "readonly" }
    case "execute_command":
    case "execute_script":
      return { category: "execution", safety: "execute" }
    case "get_task":
      return { category: "tasks", safety: "readonly" }
    case "cancel_task":
      return { category: "tasks", safety: "execute" }
    default:
      return { category: "other", safety: "unknown" }
  }
}

const SAFETY_STYLES: Record<ToolSafety, string> = {
  readonly: "bg-muted text-muted-foreground",
  write: "bg-caution/12 text-caution",
  execute: "bg-negative/10 text-negative",
  unknown: "bg-caution/12 text-caution",
}

export function MCPToolCatalog() {
  const { t } = useTranslation("automation")
  const [query, setQuery] = useState("")
  const tools = useQuery({
    queryKey: queryKeys.automation.tools,
    queryFn: automationApi.listTools,
    staleTime: Infinity,
  })

  const grouped = useMemo(() => {
    const map: Record<ToolCategoryKey, Array<{ tool: MCPTool; safety: ToolSafety }>> = {
      servers: [],
      files: [],
      execution: [],
      tasks: [],
      other: [],
    }
    const needle = query.trim().toLocaleLowerCase()
    for (const tool of tools.data ?? []) {
      if (![tool.name, t(`toolNames.${tool.name}`, { defaultValue: tool.name }), t(`toolDescriptions.${tool.name}`, { defaultValue: tool.description })]
        .some(value => value?.toLocaleLowerCase().includes(needle))) continue
      const { category, safety } = classifyTool(tool.name)
      map[category].push({ tool, safety })
    }
    return CATEGORY_ORDER.filter((key) => map[key].length > 0).map((key) => ({
      key,
      items: map[key],
    }))
  }, [query, t, tools.data])

  if (tools.isPending) return <PageLoading className="min-h-0 py-8" />
  if (tools.isError) return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-negative">
      {t("toolsFailed")}<Button variant="outline" size="sm" onClick={() => void tools.refetch()}>{t("retry")}</Button>
    </div>
  )
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <SearchInput
          wrapperClassName="sm:max-w-xs"
          value={query}
          onValueChange={setQuery}
          placeholder={t("toolSearch")}
          aria-label={t("toolSearch")}
        />
        <p className="text-xs text-muted-foreground">{t("toolsPermissionHelp")}</p>
      </div>
      {grouped.length === 0 && <p className="text-sm text-muted-foreground">{t(query ? "noMatch" : "noTools")}</p>}
      {grouped.map(({ key, items }) => (
        <section key={key} className="space-y-2">
          <h3 className="text-sm font-semibold">{key === "other" ? t("otherTools") : t(`toolCategories.${key}`)}
            <span className="ml-2 text-xs font-normal tabular-nums text-muted-foreground">{items.length}</span>
          </h3>
          <ul className="divide-y divide-divider">
            {items.map(({ tool, safety }) => {
              const label = t(`toolNames.${tool.name}`, { defaultValue: tool.name })
              return (
                <li key={tool.name} className="flex min-w-0 items-start gap-3 py-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <p className="break-words text-sm font-medium">{label}</p>
                      {label !== tool.name && <code className="break-all font-mono text-xs text-muted-foreground">{tool.name}</code>}
                    </div>
                    <p className="break-words text-xs leading-5 text-muted-foreground">{t(`toolDescriptions.${tool.name}`, { defaultValue: tool.description })}</p>
                  </div>
                  <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", SAFETY_STYLES[safety])}>
                    {safety === "unknown" ? t("unknownSafety") : t(`toolSafety.${safety}`)}
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
