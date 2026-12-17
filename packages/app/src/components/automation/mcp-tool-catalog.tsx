import { ListScroll } from "@/components/ui/scroll-area"
import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { SearchInput } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { automationApi } from "@/lib/api/automation"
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
  readonly: "text-muted-foreground",
  write: "text-caution",
  execute: "text-negative",
  unknown: "text-caution",
}

export function MCPToolCatalog() {
  const { t } = useTranslation("automation")
  const [query, setQuery] = useState("")
  const tools = useQuery({
    queryKey: queryKeys.automation.tools,
    queryFn: automationApi.listTools,
    staleTime: Infinity,
  })

  const rows = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return (tools.data ?? []).map(tool => {
      const { category, safety } = classifyTool(tool.name)
      return {
        name: tool.name,
        label: t(`toolNames.${tool.name}`, { defaultValue: tool.name }),
        description: t(`toolDescriptions.${tool.name}`, { defaultValue: tool.description }),
        category,
        group: category === "other" ? t("otherTools") : t(`toolCategories.${category}`),
        safety,
        operation: safety === "unknown" ? t("unknownSafety") : t(`toolSafety.${safety}`),
      }
    }).filter(row => [row.name, row.label, row.description, row.group, row.operation]
      .some(value => value?.toLocaleLowerCase().includes(needle)))
      .sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category))
  }, [query, t, tools.data])

  if (tools.isPending) return <PageLoading className="min-h-0 py-8" />
  if (tools.isError) return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-negative">
      {t("toolsFailed")}<Button variant="outline" size="sm" onClick={() => void tools.refetch()}>{t("retry")}</Button>
    </div>
  )
  return (
    <div className="@container/catalog flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2">
        <SearchInput className="sm:max-w-xs" value={query} placeholder={t("toolSearch")} aria-label={t("toolSearch")} onChange={event => setQuery(event.target.value)} />
        <p className="text-xs text-muted-foreground">{t("toolsPermissionHelp")}</p>
      </div>
      <ListScroll
        outside
        key={query}
        className="min-h-36 grow basis-0"
        tabIndex={0}
        role="region"
        aria-label={t("tabs.tools")}
        viewportClassName="focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <Table fixedLayout aria-label={t("tabs.tools")}>
          <TableHeader className="sticky top-0 z-10">
            <TableRow className="hover:bg-table-header">
              <TableHead className="@2xl/catalog:w-[30%]">{t("columns.tool")}</TableHead>
              <TableHead className="hidden @2xl/catalog:table-cell">{t("columns.purpose")}</TableHead>
              <TableHead className="hidden w-28 @2xl/catalog:table-cell">{t("columns.category")}</TableHead>
              <TableHead className="w-24 text-right">{t("columns.operation")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow><TableCell colSpan={4} className="h-24 text-center text-muted-foreground">{t(query ? "noMatch" : "noTools")}</TableCell></TableRow>
            )}
            {rows.map(row => (
              <TableRow key={row.name}>
                <TableCell className="space-y-1 whitespace-normal [overflow-wrap:anywhere]">
                  <p className="font-medium">{row.label}</p>
                  {row.label !== row.name && <code className="block text-xs text-muted-foreground dark:text-detail-foreground">{row.name}</code>}
                  <p className="text-xs leading-5 text-muted-foreground @2xl/catalog:hidden">{row.description}</p>
                </TableCell>
                <TableCell className="hidden whitespace-normal text-[13px] leading-5 [overflow-wrap:anywhere] @2xl/catalog:table-cell">{row.description}</TableCell>
                <TableCell className="hidden text-xs text-muted-foreground @2xl/catalog:table-cell">{row.group}</TableCell>
                <TableCell className="text-right text-xs">
                  <span className={cn("font-medium", SAFETY_STYLES[row.safety])}>{row.operation}</span>
                  <span className="mt-1 block text-muted-foreground @2xl/catalog:hidden">{row.group}</span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ListScroll>
    </div>
  )
}
