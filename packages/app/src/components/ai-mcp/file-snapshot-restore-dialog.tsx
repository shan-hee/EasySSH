import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { AlertTriangle, CheckCircle2, History, RotateCcw } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ListScroll } from "@/components/ui/scroll-area"
import { LogTimestamp } from "@/components/logs/log-table-parts"
import { UnifiedDiffView } from "./unified-diff-view"
import {
  buildUnifiedDiff,
  restoreFileSnapshot,
  useAIMCPPreviewStore,
  type FileChangeSnapshot,
} from "@/lib/ai-mcp-preview"

export function FileSnapshotRestoreDialog({
  open,
  onOpenChange,
  initialSnapshotId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialSnapshotId?: string | null
}) {
  const { t } = useTranslation("taskCenter")
  const store = useAIMCPPreviewStore()
  const [selectedId, setSelectedId] = useState<string | null>(initialSnapshotId ?? null)
  const [confirmForce, setConfirmForce] = useState(false)

  const snapshots = store.file_snapshots
  const activeSnapshot: FileChangeSnapshot | null = useMemo(() => {
    const id = selectedId ?? initialSnapshotId
    return snapshots.find((s) => s.id === id) ?? snapshots[0] ?? null
  }, [initialSnapshotId, selectedId, snapshots])

  const hasConflict = Boolean(
    activeSnapshot &&
      activeSnapshot.after_sha256 &&
      activeSnapshot.current_remote_sha256 &&
      activeSnapshot.after_sha256 !== activeSnapshot.current_remote_sha256 &&
      !activeSnapshot.restored_at,
  )

  const changeDiff = useMemo(() => {
    if (!activeSnapshot) return ""
    return buildUnifiedDiff(
      activeSnapshot.before_content ?? "",
      activeSnapshot.after_content ?? "",
      activeSnapshot.path,
    )
  }, [activeSnapshot])

  const conflictDiff = useMemo(() => {
    if (!activeSnapshot || !hasConflict) return ""
    return buildUnifiedDiff(
      activeSnapshot.current_remote_content ?? "",
      activeSnapshot.before_content ?? "",
      `${activeSnapshot.path} (current -> snapshot)`,
    )
  }, [activeSnapshot, hasConflict])

  const handleRestore = (force = false) => {
    if (!activeSnapshot) return
    const result = restoreFileSnapshot(activeSnapshot.id, force)
    if (result.conflict) {
      setConfirmForce(true)
      toast.warning(t("snapshots.conflictDetected"))
      return
    }
    if (result.ok) {
      setConfirmForce(false)
      toast.success(t("snapshots.restoredSuccess", { path: activeSnapshot.path }))
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setConfirmForce(false)
        onOpenChange(next)
      }}
    >
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="shrink-0 border-b border-divider px-6 py-4 pr-12">
          <div className="flex items-center gap-2">
            <History className="size-4 text-muted-foreground" />
            <DialogTitle className="text-base">{t("snapshots.dialogTitle")}</DialogTitle>
          </div>
          <DialogDescription className="text-xs">{t("snapshots.dialogDesc")}</DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 sm:grid-cols-[15rem_minmax(0,1fr)]">
          <ListScroll className="border-b border-divider sm:border-r sm:border-b-0" contentClassName="divide-y divide-divider">
            {snapshots.map((snap) => {
              const selected = snap.id === activeSnapshot?.id
              const itemConflict = Boolean(
                snap.after_sha256 &&
                  snap.current_remote_sha256 &&
                  snap.after_sha256 !== snap.current_remote_sha256 &&
                  !snap.restored_at,
              )
              return (
                <button
                  key={snap.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(snap.id)
                    setConfirmForce(false)
                  }}
                  className={`w-full space-y-1 px-3.5 py-2.5 text-left transition-colors ${
                    selected ? "bg-surface-selected" : "hover:bg-surface-hover"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="truncate font-mono text-xs font-medium text-foreground">{snap.path}</span>
                    {snap.restored_at ? (
                      <Badge variant="success" className="h-4 px-1 text-[10px] font-normal">
                        {t("snapshots.restored")}
                      </Badge>
                    ) : itemConflict ? (
                      <Badge variant="warning" className="h-4 px-1 text-[10px] font-normal">
                        {t("snapshots.conflict")}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {snap.server_name} · {snap.actor_label}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    <LogTimestamp value={snap.created_at} inline />
                  </p>
                </button>
              )
            })}
          </ListScroll>

          <ListScroll className="min-h-0" contentClassName="space-y-4 p-5">
            {activeSnapshot ? (
              <>
                <div className="space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">
                      {activeSnapshot.path}
                    </code>
                    <Badge variant="outline" className="h-5 font-mono text-[11px] font-normal">
                      {activeSnapshot.operation}
                    </Badge>
                    <span className="text-muted-foreground">{activeSnapshot.server_name}</span>
                  </div>
                  <p className="text-foreground">{activeSnapshot.reason}</p>
                  <div className="grid gap-1 font-mono text-[11px] text-muted-foreground">
                    <span>before: {activeSnapshot.before_sha256?.slice(0, 16) ?? "—"}</span>
                    <span>after:  {activeSnapshot.after_sha256?.slice(0, 16) ?? "—"}</span>
                    <span>remote: {activeSnapshot.current_remote_sha256?.slice(0, 16) ?? "—"}</span>
                  </div>
                </div>

                {activeSnapshot.restored_at ? (
                  <div className="flex items-center gap-2 rounded-md border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="size-4 shrink-0" />
                    <span>
                      {t("snapshots.alreadyRestored")} · <LogTimestamp value={activeSnapshot.restored_at} inline />
                    </span>
                  </div>
                ) : null}

                {hasConflict ? (
                  <div className="space-y-2 rounded-md border border-amber-500/30 bg-amber-500/[0.07] p-3 text-xs text-amber-800 dark:text-amber-300">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                      <p className="leading-5">{t("snapshots.conflictExplanation")}</p>
                    </div>
                    <UnifiedDiffView
                      diff={conflictDiff}
                      title={t("snapshots.conflictDiffTitle")}
                      maxHeightClassName="max-h-48"
                    />
                  </div>
                ) : null}

                <UnifiedDiffView
                  diff={changeDiff}
                  title={t("snapshots.originalChangeDiff")}
                  maxHeightClassName="max-h-60"
                />
              </>
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">{t("snapshots.empty")}</p>
            )}
          </ListScroll>
        </div>

        <DialogFooter className="shrink-0 border-t border-divider px-6 py-3">
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            {t("snapshots.close")}
          </Button>
          {activeSnapshot && !activeSnapshot.restored_at ? (
            confirmForce ? (
              <Button type="button" variant="destructive" size="sm" onClick={() => handleRestore(true)}>
                <RotateCcw className="size-3.5" />
                {t("snapshots.confirmForceRestore")}
              </Button>
            ) : (
              <Button type="button" size="sm" onClick={() => handleRestore(false)}>
                <RotateCcw className="size-3.5" />
                {t("snapshots.restoreVersion")}
              </Button>
            )
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
