import { useCallback, useMemo, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { ArrowLeft, Download, Plus, X } from "lucide-react"
import { toast } from "sonner"

import { DashboardPageContent } from "@/components/dashboard-page-content"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { TableColumnVisibility } from "@/components/ui/column-visibility"
import { DataTable, DEFAULT_TABLE_PAGE_SIZE } from "@/components/ui/data-table"
import { DataTableFacetedFilter } from "@/components/ui/data-table-faceted-filter"
import { DataTableToolbar } from "@/components/ui/data-table-toolbar"
import { SearchInput } from "@/components/ui/input"
import { useAuthReady } from "@/hooks/use-auth-ready"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import type { scriptsApi, serversApi, batchTasksApi, Script } from "@/lib/api"
import { useCopySelection } from "@/components/ui/table-selection"
import { downloadJson } from "@/lib/download-json"
import { scriptsCatalogQueryOptions } from "@/lib/dashboard-query-options"
import { getErrorMessage } from "@/lib/error-utils"
import { queryKeys } from "@/lib/query-keys"
import { createScriptColumns } from "./script-columns"
import { ScriptEditor } from "./script-editor"
import { ScriptExecutionDialog } from "./script-execution-dialog"

export interface ScriptsPageAdapters {
  scripts: Pick<typeof scriptsApi, "list" | "create" | "update" | "delete">
  servers: Pick<typeof serversApi, "list">
  batchTasks: Pick<typeof batchTasksApi, "create"> & {
    start: (id: string) => Promise<{ task_run_id: string; status: string }>
  }
}

export interface ScriptsPageProps {
  adapters: ScriptsPageAdapters
  hidePageHeader?: boolean
  desktopMode?: boolean
  onReturnToTerminal?: () => void
  ready?: boolean
  executionRedirectPath?: string | null
  onExecutionStarted?: () => void | Promise<void>
}

function options(values: string[]) {
  return Array.from(new Set(values.filter(Boolean)))
    .sort((a, b) => a.localeCompare(b))
    .map(value => ({ value, label: value }))
}

export default function ScriptsPage({
  adapters, hidePageHeader, desktopMode, onReturnToTerminal, ready,
  executionRedirectPath = "/dashboard/tasks", onExecutionStarted,
}: ScriptsPageProps) {
  const { t, i18n } = useTranslation("scripts")
  const { t: common } = useTranslation("common")
  const queryClient = useQueryClient()
  const copySelection = useCopySelection()
  const { ready: authReady } = useAuthReady()
  const { confirm, confirmDialog } = useConfirmDialog()
  const [editor, setEditor] = useState<Script | "create" | null>(null)
  const [execution, setExecution] = useState<Script | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [tags, setTags] = useState<string[]>([])
  const [authors, setAuthors] = useState<string[]>([])
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_TABLE_PAGE_SIZE)

  const catalog = useQuery({
    ...scriptsCatalogQueryOptions(queryClient, adapters.scripts),
    enabled: ready ?? authReady,
  })
  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: queryKeys.scripts.all }),
    [queryClient],
  )
  const available = useMemo(() => ({
    authors: options((catalog.data ?? []).map(script => script.author)),
    tags: options((catalog.data ?? []).flatMap(script => script.tags ?? [])),
  }), [catalog.data])
  const showAuthors = !desktopMode && (available.authors.length > 1 || authors.length > 0)
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return (catalog.data ?? []).filter(script =>
      (!term || [script.name, script.description].some(value => value?.toLowerCase().includes(term))) &&
      (!authors.length || authors.includes(script.author)) &&
      (!tags.length || tags.some(tag => script.tags?.includes(tag))),
    )
  }, [catalog.data, search, authors, tags])
  const hasFilters = Boolean(search || authors.length || tags.length)
  const columns = useMemo(() => createScriptColumns({
    locale: i18n.language,
    deletingId,
    onExecute: setExecution,
    onEdit: setEditor,
    onDelete: async script => {
      if (!await confirm({
        title: script.name,
        description: t("toastDeleteConfirm"),
        variant: "destructive",
        confirmText: t("actionDelete"),
      })) return
      setDeletingId(script.id)
      try {
        await adapters.scripts.delete(script.id)
        toast.success(t("toastDeleteSuccess"))
        await refresh()
      } catch (error) {
        toast.error(getErrorMessage(error, t("toastDeleteFailed")))
      } finally {
        setDeletingId(null)
      }
    },
    t,
  }).filter(column => showAuthors || column.id !== "author"),
  [adapters.scripts, confirm, deletingId, showAuthors, refresh, i18n.language, t])

  return (
    <>
      {confirmDialog}
      {!hidePageHeader && <PageHeader title={t("pageTitle")} />}
      <DashboardPageContent className="min-h-auto gap-3">
        {onReturnToTerminal && (
          <Button className="self-start" size="sm" variant="ghost" onClick={onReturnToTerminal}>
            <ArrowLeft />{t("back")}
          </Button>
        )}
        {catalog.error && (
          <div role="alert" className="flex items-center justify-between gap-2 text-sm text-destructive">
            {getErrorMessage(catalog.error, t("toastLoadFailed"))}
            <Button variant="outline" size="sm" onClick={refresh} disabled={catalog.isFetching}>{common("retry")}</Button>
          </div>
        )}
        <DataTable
          columns={columns}
          data={filtered}
          loading={catalog.isPending}
          selection={{
            tableId: desktopMode ? "desktop-scripts" : "scripts",
            scope: JSON.stringify([search, tags, authors]),
            rowId: script => script.id,
            rowLabel: script => script.name,
            actions: selected => [
              copySelection(t("copyNames"), selected.map(script => script.name)),
              {
                label: t("exportScripts"), icon: Download,
                onSelect: () => downloadJson(selected.map(({ name, description, content, language, tags }) =>
                  ({ name, description, content, language, tags })), "scripts"),
              },
            ],
          }}
          initialColumnVisibility={{ description: false, content: false }}
          currentPage={Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)))}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={size => { setPageSize(size); setPage(1) }}
          onRowClick={script => setEditor(script)}
          emptyMessage={catalog.error ? t("toastLoadFailed") : hasFilters ? common("tableFilterEmpty") : t("tableEmpty")}
          toolbar={(table, multiSelect) => (
            <DataTableToolbar
              onRefresh={refresh}
              filterSlot={(
                <>
                  <SearchInput
                    aria-label={t("tableSearchPlaceholder")}
                    placeholder={t("tableSearchPlaceholder")}
                    className="w-full sm:w-60 lg:w-72"
                    value={search}
                    onChange={event => { setPage(1); setSearch(event.target.value) }}
                    clearAction={{ label: common("clearSearch"), onClear: () => { setPage(1); setSearch("") } }}
                  />
                  {showAuthors && (
                    <DataTableFacetedFilter
                      title={t("filterAuthorTitle")}
                      options={available.authors}
                      values={authors}
                      onValuesChange={values => { setPage(1); setAuthors(values) }}
                    />
                  )}
                  <DataTableFacetedFilter
                    title={t("filterTagsTitle")}
                    options={available.tags}
                    values={tags}
                    onValuesChange={values => { setPage(1); setTags(values) }}
                  />
                  {hasFilters && (
                    <Button variant="ghost" size="sm" onClick={() => {
                      setPage(1)
                      setSearch("")
                      setTags([])
                      setAuthors([])
                    }}>
                      <X />{common("tableClearFilters")}
                    </Button>
                  )}
                </>
              )}
            >
              {multiSelect}
              <TableColumnVisibility table={table} labels={{
                description: t("cvDescription"),
                content: t("cvContent"),
                tags: t("cvTags"),
                author: t("cvAuthor"),
                updated_at: t("cvUpdatedAt"),
                executions: t("cvExecutions"),
              }} />
              <Button size="sm" onClick={() => setEditor("create")}><Plus />{t("btnNew")}</Button>
            </DataTableToolbar>
          )}
        />
      </DashboardPageContent>
      {editor && (
        <ScriptEditor
          script={editor === "create" ? null : editor}
          tags={available.tags}
          client={adapters.scripts}
          onClose={() => setEditor(null)}
          onSaved={refresh}
        />
      )}
      {execution && (
        <ScriptExecutionDialog
          script={execution}
          adapters={adapters}
          executionRedirectPath={executionRedirectPath}
          onExecutionStarted={onExecutionStarted}
          onClose={() => setExecution(null)}
          onRefresh={refresh}
        />
      )}
    </>
  )
}
