import { useEffect, useMemo, useRef, useState } from "react"
import { useQuery } from "@easyssh/app/providers/query-provider"
import { useTranslation } from "react-i18next"
import { ListScroll } from "@easyssh/app/components/ui/scroll-area"
import { SearchInput } from "@easyssh/app/components/ui/input"
import { Button } from "@easyssh/app/components/ui/button"
import { Badge } from "@easyssh/app/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@easyssh/app/components/ui/table"
import { queryKeys } from "@easyssh/app/lib/query-keys"
import { cn } from "@easyssh/app/lib/utils"
import {
  desktopMCPApi,
  type MCPToolCategory,
} from "../adapters/desktop-mcp-api"

const CATEGORY_ORDER: MCPToolCategory[] = ["servers", "files", "execution", "tasks"]

export function MCPToolCatalogPanel() {
  const { t } = useTranslation("desktopMcp")
  const [query, setQuery] = useState("")
  const [category, setCategory] = useState<MCPToolCategory | "all">("all")
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "/" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return
      }
      if (document.querySelector("[data-slot='dialog-content'], [role='dialog'], [role='alertdialog']")) return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return
      event.preventDefault()
      searchInputRef.current?.focus()
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [])

  const toolsQuery = useQuery({
    queryKey: queryKeys.desktopMcp.tools,
    queryFn: desktopMCPApi.listTools,
    staleTime: Infinity,
  })

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return (toolsQuery.data ?? [])
      .map((tool) => {
        const label = t(`tools.names.${tool.name}`, { defaultValue: tool.name })
        const description = t(`tools.descriptions.${tool.name}`, {
          defaultValue: tool.description ?? "",
        })
        const categoryLabel = t(`tools.categories.${tool.category}`)
        return {
          ...tool,
          label,
          description,
          categoryLabel,
        }
      })
      .filter((row) => {
        if (category !== "all" && row.category !== category) return false
        if (!needle) return true
        return [row.name, row.label, row.description, row.categoryLabel].some((value) =>
          value.toLowerCase().includes(needle),
        )
      })
      .sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category))
  }, [category, query, t, toolsQuery.data])

  return (
    <div className="@container/catalog flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <SearchInput
          ref={searchInputRef}
          className="h-8 sm:max-w-xs"
          value={query}
          placeholder={t("tools.searchPlaceholder")}
          aria-label={t("tools.searchPlaceholder")}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label={t("tools.columns.category")}>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 px-2.5 text-xs text-muted-foreground aria-pressed:bg-surface-selected aria-pressed:font-semibold aria-pressed:text-foreground"
            aria-pressed={category === "all"}
            onClick={() => setCategory("all")}
          >
            {t("tools.allCategories")}
          </Button>
          {CATEGORY_ORDER.map((item) => (
            <Button
              key={item}
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 px-2.5 text-xs text-muted-foreground aria-pressed:bg-surface-selected aria-pressed:font-semibold aria-pressed:text-foreground"
              aria-pressed={category === item}
              onClick={() => setCategory(item)}
            >
              {t(`tools.categories.${item}`)}
            </Button>
          ))}
        </div>
        <p className="ml-auto hidden text-xs text-muted-foreground xl:block">
          {t("tools.matrixHint")}
        </p>
      </div>

      <ListScroll
        outside
        className="min-h-40 grow basis-0"
        tabIndex={0}
        role="region"
        aria-label={t("tabs.tools")}
        viewportClassName="focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <Table fixedLayout aria-label={t("tabs.tools")}>
          <TableHeader className="sticky top-0 z-10">
            <TableRow className="hover:bg-table-header">
              <TableHead className="@2xl/catalog:w-[28%]">{t("tools.columns.tool")}</TableHead>
              <TableHead className="hidden @2xl/catalog:table-cell">{t("tools.columns.description")}</TableHead>
              <TableHead className="hidden w-28 @2xl/catalog:table-cell">{t("tools.columns.category")}</TableHead>
              <TableHead className="w-36 text-right">{t("tools.columns.permission")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="h-24 text-center text-sm text-muted-foreground">
                  {t("tools.noMatch")}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => (
                <TableRow key={row.name}>
                  <TableCell className="space-y-1 whitespace-normal [overflow-wrap:anywhere]">
                    <p className="font-medium text-foreground">{row.label}</p>
                    <code className="block font-mono text-xs text-muted-foreground dark:text-detail-foreground">
                      {row.name}
                    </code>
                    <p className="text-xs leading-5 text-muted-foreground @2xl/catalog:hidden">
                      {row.description}
                    </p>
                  </TableCell>
                  <TableCell className="hidden whitespace-normal text-[13px] leading-5 text-muted-foreground [overflow-wrap:anywhere] @2xl/catalog:table-cell">
                    {row.description}
                  </TableCell>
                  <TableCell className="hidden text-xs text-muted-foreground @2xl/catalog:table-cell">
                    {row.categoryLabel}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex flex-col items-end gap-1">
                      {row.allowed_in_read_only ? (
                        <Badge variant="secondary" className="font-normal">
                          {t("tools.requirement.readOnly")}
                        </Badge>
                      ) : (
                        <Badge
                          variant={row.access_level === "execute" ? "error" : "warning"}
                          className="font-normal"
                        >
                          {t("tools.requirement.askRequired")}
                        </Badge>
                      )}
                      <span className={cn("text-xs text-muted-foreground @2xl/catalog:hidden")}>
                        {row.categoryLabel}
                      </span>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </ListScroll>
    </div>
  )
}
