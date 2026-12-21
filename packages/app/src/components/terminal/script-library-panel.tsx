import { ListScroll } from "@/components/ui/scroll-area"
import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Play, TextCursorInput } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useOptionalSshWorkspace } from "@/components/ssh-workspace/ssh-workspace"
import { Button } from "@/components/ui/button"
import { ToolHeader, type ToolDock } from "./terminal-toolbar"
import { toast } from "@/components/ui/sonner"
import { readCatalog } from "@/lib/paged-catalog"
import { queryKeys } from "@/lib/query-keys"
import type { Script } from "@/lib/script-types"
import { PageLoading } from "@/components/page-loading"

interface ScriptLibraryPanelProps {
  dock: ToolDock
  canExecute: boolean
  sessionLabel: string
  onApplyScript: (content: string, execute: boolean) => boolean
  onFocusTerminal: () => void
}

export function ScriptLibraryPanel({
  dock,
  canExecute,
  sessionLabel,
  onApplyScript,
  onFocusTerminal,
}: ScriptLibraryPanelProps) {
  const { t } = useTranslation("terminal")
  const workspace = useOptionalSshWorkspace()
  const workspaceScripts = workspace?.adapters.apiClient?.scripts
  if (!workspaceScripts) {
    throw new Error("Script library requires a scripts api adapter")
  }
  const client = workspaceScripts
  const [search, setSearch] = useState("")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const scriptsQuery = useQuery({
    queryKey: [...queryKeys.scripts.all, "terminal-library", workspace?.layout ?? "web"],
    queryFn: async ({ signal }) => {
      const scripts = await readCatalog(page => client.list({ page, limit: 100 }), signal)
      return scripts.map(script => ({ ...script, tags: script.tags ?? [] }))
    },
    enabled: dock.active,
    staleTime: 0,
  })
  const scripts = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    return (scriptsQuery.data ?? []).filter((script) => (
      !query || [script.name, script.description, script.content, ...script.tags]
        .some((value) => value?.toLocaleLowerCase().includes(query))
    ))
  }, [scriptsQuery.data, search])
  const selected = selectedId ? scripts.find(script => script.id === selectedId) : scripts[0]
  const multiline = !!selected && /[\r\n]/.test(selected.content.trimEnd())
  const disabled = !canExecute || !selected?.content.trim() || scriptsQuery.isError

  const refreshScripts = async () => {
    const result = await scriptsQuery.refetch()
    if (result.isError) {
      toast.error(t("scriptLibraryLoadFailed"))
    } else {
      toast.success(t("scriptLibraryRefreshed", { count: result.data?.length ?? 0 }))
    }
  }

  const applyScript = (script: Script, execute: boolean) => {
    if (!canExecute || scriptsQuery.isError || !script.content.trim()) return
    if (!execute && /[\r\n]/.test(script.content.trimEnd())) return
    if (!onApplyScript(script.content, execute)) return
    onFocusTerminal()
  }

  return (
    <>
      <ToolHeader title={t("scriptLibraryTitle")} target={sessionLabel}
        search={search} onSearch={value => { setSearch(value); setSelectedId(null) }}
        placeholder={t("scriptLibrarySearch")} refreshing={scriptsQuery.isFetching} refresh={refreshScripts}
        dock={dock} />
      {scriptsQuery.isError && (
        <div role="alert" className="flex items-center justify-center gap-2 p-2 text-sm">
          <p className="text-destructive">{t("scriptLibraryLoadFailed")}</p>
          <Button variant="outline" size="sm" disabled={scriptsQuery.isFetching} onClick={() => void refreshScripts()}>{t("common:retry")}</Button>
        </div>
      )}
      {scriptsQuery.isPending ? (
        <PageLoading className="min-h-0 py-8" />
      ) : !scriptsQuery.data ? null : scripts.length === 0 ? (
        <p className="p-8 text-center text-sm text-muted-foreground">
          {t(search.trim() ? "scriptLibraryNoResults" : "scriptLibraryEmpty")}
        </p>
      ) : (
        <div className="grid min-h-0 flex-1 grid-rows-[2fr_3fr] gap-2 p-2 pt-0 @min-[32rem]/dock:grid-cols-[2fr_3fr] @min-[32rem]/dock:grid-rows-1">
          <ListScroll contentClassName="space-y-0.5" aria-label={t("scriptLibraryTitle")}>
            {scripts.map(script => (
              <button type="button" key={script.id} aria-pressed={script.id === selected?.id}
                onClick={() => setSelectedId(script.id)}
                className="block w-full rounded-md px-3 py-2 text-left transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:bg-surface-selected">
                <span className="block truncate text-sm font-medium" title={script.name}>{script.name}</span>
                {script.description && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{script.description}</span>}
              </button>
            ))}
          </ListScroll>
          {selected && (
            <div className="flex min-h-0 min-w-0 flex-col rounded-lg bg-muted/60">
              <ListScroll key={selected.id} className="flex-1" contentClassName="space-y-2 p-3 motion-safe:animate-overlay-content-in">
                <h4 className="break-all text-sm font-medium">{selected.name}</h4>
                {selected.description && <p className="break-words text-xs text-muted-foreground">{selected.description}</p>}
                {selected.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {selected.tags.map(tag => <span key={tag} className="max-w-full truncate rounded bg-popover px-1.5 py-0.5 text-xs">{tag}</span>)}
                  </div>
                )}
                <pre tabIndex={0} className="whitespace-pre-wrap break-all py-1 font-mono text-xs leading-relaxed"><code>{selected.content}</code></pre>
              </ListScroll>
              <div className="flex shrink-0 flex-wrap justify-end gap-1 p-2">
                <span title={multiline ? t("scriptLibraryMultilineInsertHint") : undefined}>
                  <Button size="sm" variant="ghost" disabled={disabled || multiline} onClick={() => applyScript(selected, false)}>
                    <TextCursorInput />{t("scriptLibraryInsert")}
                  </Button>
                </span>
                <Button size="sm" disabled={disabled} onClick={() => applyScript(selected, true)}>
                  <Play />{t("scriptLibraryExecute")}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  )
}
