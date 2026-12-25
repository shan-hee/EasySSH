import { useWorkspaceAction } from "@/components/ssh-workspace/use-workspace-action"
import { useState, useMemo } from "react"
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  FolderOpen,
  Layers,
  MoreHorizontal,
  RefreshCw,
  Search,
  X,
} from "lucide-react"
import { DockerIcon } from "./DockerIcon"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { DockerContainer, ContainerFilter } from "../types"
import { getComposeInfo } from "../types"
import { ContainerItem } from "./ContainerItem"
import { ContainerLogs } from "./ContainerLogs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  Dialog,
  DialogContent,
} from "@/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogFooter,
  FormDialogHeader,
} from "@/components/ui/form-dialog"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import { useTerminalStore } from "@/stores/terminal-store"
import { toast } from "sonner"
import type { DockerApiClient } from "@/lib/api/docker"

interface ContainerListProps {
  containers: DockerContainer[]
  serverId: string
  sessionId: string
  dockerClient: DockerApiClient
  onRefresh: () => void
}

interface ContainerGroup {
  project: string
  containers: DockerContainer[]
  runningCount: number
  workDir?: string
}

function getContainerDisplayName(container: DockerContainer): string {
  const name = container.names?.[0] || container.id.slice(0, 12)
  return name.startsWith("/") ? name.slice(1) : name
}

type GroupActionMode = "pull" | "pull-restart"

interface GroupActionInfo {
  mode: GroupActionMode
  project: string
  workDir: string
  command: string
}

function escapeForDoubleQuotes(value: string): string {
  return value.replace(/([\\$"`])/g, "\\$1")
}

function buildComposeProjectCommand(workDir: string, mode: GroupActionMode): string {
  const safeWorkDir = escapeForDoubleQuotes(workDir)
  const pullCommand = `cd "${safeWorkDir}" && docker compose pull`
  if (mode === "pull") return pullCommand
  return `${pullCommand} && docker compose up -d`
}

function sortContainers(containers: DockerContainer[]): DockerContainer[] {
  return containers.slice().sort((a, b) => {
    const nameA = getContainerDisplayName(a).toLowerCase()
    const nameB = getContainerDisplayName(b).toLowerCase()
    const nameCmp = nameA.localeCompare(nameB)
    if (nameCmp !== 0) return nameCmp
    return a.id.localeCompare(b.id)
  })
}

function matchesSearch(container: DockerContainer, term: string): boolean {
  if (!term) return true
  const name = getContainerDisplayName(container).toLowerCase()
  if (name.includes(term)) return true
  if (container.image?.toLowerCase().includes(term)) return true
  const compose = getComposeInfo(container.labels || {})
  if (compose.project?.toLowerCase().includes(term)) return true
  if (compose.service?.toLowerCase().includes(term)) return true
  if (container.ports?.some(p =>
    String(p.publicPort ?? "").includes(term) || String(p.privatePort ?? "").includes(term),
  )) {
    return true
  }
  return false
}

export function ContainerList({
  containers,
  serverId,
  sessionId,
  dockerClient,
  onRefresh,
}: ContainerListProps) {
  const can = useWorkspaceAction()
  const terminalAvailable = useTerminalStore(state => Boolean(state.getTerminal(sessionId)?.wsConnection))
  const { t } = useTranslation("terminal")
  const getTerminal = useTerminalStore(state => state.getTerminal)

  const [filter, setFilter] = useState<ContainerFilter>("all")
  const [query, setQuery] = useState("")
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set())
  const [logsOpen, setLogsOpen] = useState(false)
  const [selectedContainer, setSelectedContainer] = useState<{ id: string; name: string } | null>(null)
  const [groupActionDialogOpen, setGroupActionDialogOpen] = useState(false)
  const [groupActionInfo, setGroupActionInfo] = useState<GroupActionInfo | null>(null)

  const normalizedQuery = query.trim().toLowerCase()

  const filteredContainers = useMemo(() => {
    return containers.filter(c => {
      if (filter === "running" && c.state !== "running") return false
      if (filter === "stopped" && c.state === "running") return false
      return matchesSearch(c, normalizedQuery)
    })
  }, [containers, filter, normalizedQuery])

  const groupedContainers = useMemo(() => {
    const composeMap = new Map<string, ContainerGroup>()
    const unassigned: DockerContainer[] = []

    filteredContainers.forEach(container => {
      const composeInfo = getComposeInfo(container.labels || {})
      if (composeInfo.isCompose && composeInfo.project) {
        const existingGroup = composeMap.get(composeInfo.project)
        const isRunning = container.state === "running" ? 1 : 0
        if (existingGroup) {
          existingGroup.containers.push(container)
          existingGroup.runningCount += isRunning
          if (!existingGroup.workDir && composeInfo.workDir) {
            existingGroup.workDir = composeInfo.workDir
          }
        } else {
          composeMap.set(composeInfo.project, {
            project: composeInfo.project,
            containers: [container],
            runningCount: isRunning,
            workDir: composeInfo.workDir,
          })
        }
        return
      }
      unassigned.push(container)
    })

    const composeGroups: ContainerGroup[] = Array.from(composeMap.values())
      .map(group => ({ ...group, containers: sortContainers(group.containers) }))
      .sort((a, b) => a.project.localeCompare(b.project))

    return {
      composeGroups,
      unassigned: sortContainers(unassigned),
    }
  }, [filteredContainers])

  const counts = useMemo(() => {
    const running = containers.filter(c => c.state === "running").length
    return {
      all: containers.length,
      running,
      stopped: containers.length - running,
    }
  }, [containers])

  const allGroupKeys = useMemo(() => {
    const keys = groupedContainers.composeGroups.map(g => g.project)
    if (groupedContainers.unassigned.length > 0) keys.push("__unassigned__")
    return keys
  }, [groupedContainers])

  const allCollapsed = allGroupKeys.length > 0 && allGroupKeys.every(k => collapsedGroups.has(k))

  const toggleGroup = (key: string) => {
    setCollapsedGroups(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const toggleAllGroups = () => {
    if (allCollapsed) setCollapsedGroups(new Set())
    else setCollapsedGroups(new Set(allGroupKeys))
  }

  const handleViewLogs = (containerId: string, name: string) => {
    setSelectedContainer({ id: containerId, name })
    setLogsOpen(true)
  }

  const handleOpenWorkDir = (group: ContainerGroup) => {
    if (!group.workDir) {
      toast.error(t("dockerContainerGroupWorkDirMissing", { project: group.project }))
      return
    }
    if (!can("terminal.connect") || !terminalAvailable) {
      toast.error(t("dockerTerminalNotConnected"))
      return
    }
    const terminalInstance = getTerminal(sessionId)
    if (!terminalInstance?.wsConnection) {
      toast.error(t("dockerTerminalNotConnected"))
      return
    }
    terminalInstance.wsConnection.sendInput(`cd "${escapeForDoubleQuotes(group.workDir)}"\r`)
    toast.success(t("dockerCdCommandSent", { project: group.project }))
  }

  const openGroupActionDialog = (group: ContainerGroup, mode: GroupActionMode) => {
    if (!group.workDir) {
      toast.error(t("dockerContainerGroupWorkDirMissing", { project: group.project }))
      return
    }
    setGroupActionInfo({
      mode,
      project: group.project,
      workDir: group.workDir,
      command: buildComposeProjectCommand(group.workDir, mode),
    })
    setGroupActionDialogOpen(true)
  }

  const handleConfirmGroupAction = () => {
    if (!groupActionInfo || !can("docker.manage") || !can("terminal.connect")) return
    const terminalInstance = getTerminal(sessionId)
    if (!terminalInstance?.wsConnection) {
      toast.error(t("dockerTerminalNotConnected"))
      return
    }
    terminalInstance.wsConnection.sendInput(groupActionInfo.command + "\r")
    toast.success(t("dockerUpdateCommandSent"))
    setGroupActionDialogOpen(false)
  }

  const filters: { key: ContainerFilter; label: string; count: number }[] = [
    { key: "all", label: t("dockerFilterAll"), count: counts.all },
    { key: "running", label: t("dockerFilterRunning"), count: counts.running },
    { key: "stopped", label: t("dockerFilterStopped"), count: counts.stopped },
  ]

  const canGroupTerminal = can("docker.manage") && can("terminal.connect") && terminalAvailable

  return (
    <div className="flex flex-col">
      {/* Sticky search + compact filter bar */}
      <div className="sticky top-0 z-10 mb-2 space-y-1.5 border-b bg-background/95 pb-2 pt-0.5 backdrop-blur-sm">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={t("dockerSearchPlaceholder")}
            aria-label={t("dockerSearchPlaceholder")}
            className="h-7 pl-7 pr-7 text-xs md:text-xs"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label={t("dockerClearSearch")}
              className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          )}
        </div>

        <div className="flex items-center justify-between gap-1">
          <div className="flex flex-wrap items-center gap-0.5">
            {filters.map(f => (
              <button
                key={f.key}
                type="button"
                aria-pressed={filter === f.key}
                onClick={() => setFilter(f.key)}
                className={cn(
                  "rounded-md px-2 py-0.5 text-[11px] tabular-nums transition-colors",
                  filter === f.key
                    ? "bg-muted font-medium text-foreground"
                    : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                )}
              >
                {f.label} <span className="opacity-70">{f.count}</span>
              </button>
            ))}
          </div>

          {allGroupKeys.length > 1 && !normalizedQuery && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
                  aria-label={t(allCollapsed ? "dockerExpandAllGroups" : "dockerCollapseAllGroups")}
                  onClick={toggleAllGroups}
                >
                  {allCollapsed ? <ChevronsUpDown className="size-3.5" /> : <ChevronsDownUp className="size-3.5" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {t(allCollapsed ? "dockerExpandAllGroups" : "dockerCollapseAllGroups")}
              </TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Container list */}
      <div className="flex flex-col gap-2">
        {filteredContainers.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-6 text-muted-foreground">
            <DockerIcon className="mb-2 size-7 opacity-40" />
            <span className="text-xs">
              {normalizedQuery ? t("dockerNoMatchingContainers") : t("dockerNoContainers")}
            </span>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {groupedContainers.composeGroups.map(group => {
              const isCollapsed = !normalizedQuery && collapsedGroups.has(group.project)
              const allUp = group.runningCount === group.containers.length
              return (
                <section key={group.project} className="overflow-hidden rounded-md border border-border/60">
                  <div className="flex items-center gap-1 bg-muted/35 px-1.5 py-1">
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleGroup(group.project)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-medium hover:text-foreground"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <Layers className="size-3 shrink-0 text-muted-foreground" />
                      <span className="truncate" title={group.project}>{group.project}</span>
                      <span
                        className={cn(
                          "shrink-0 rounded px-1 py-px text-[10px] tabular-nums",
                          allUp ? "bg-positive/10 text-positive-ink" : "bg-muted text-muted-foreground",
                        )}
                      >
                        {group.runningCount}/{group.containers.length}
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      {group.workDir && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="size-6 text-muted-foreground hover:text-foreground"
                              disabled={!can("terminal.connect") || !terminalAvailable}
                              aria-label={t("dockerOpenComposeDir")}
                              onClick={() => handleOpenWorkDir(group)}
                            >
                              <FolderOpen className="size-3" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent side="bottom">{t("dockerOpenComposeDir")}</TooltipContent>
                        </Tooltip>
                      )}

                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            className="size-6 text-muted-foreground hover:text-foreground"
                            disabled={!canGroupTerminal}
                            aria-label={t("dockerMoreActions")}
                          >
                            <MoreHorizontal className="size-3.5" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-44">
                          <DropdownMenuItem onSelect={() => openGroupActionDialog(group, "pull")}>
                            <Download className="size-3.5" />
                            {t("dockerContainerGroupPull")}
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => openGroupActionDialog(group, "pull-restart")}>
                            <RefreshCw className="size-3.5" />
                            {t("dockerContainerGroupPullRestart")}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>

                  {!isCollapsed && (
                    <div className="flex flex-col">
                      {group.containers.map(container => (
                        <ContainerItem
                          key={container.id}
                          container={container}
                          serverId={serverId}
                          sessionId={sessionId}
                          dockerClient={dockerClient}
                          onRefresh={onRefresh}
                          onViewLogs={handleViewLogs}
                        />
                      ))}
                    </div>
                  )}
                </section>
              )
            })}

            {groupedContainers.unassigned.length > 0 && (() => {
              const isCollapsed = !normalizedQuery && collapsedGroups.has("__unassigned__")
              const unassignedRunning = groupedContainers.unassigned.filter(c => c.state === "running").length
              return (
                <section className="overflow-hidden rounded-md border border-border/60">
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    onClick={() => toggleGroup("__unassigned__")}
                    className="flex w-full items-center gap-1.5 bg-muted/35 px-1.5 py-1 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="size-3.5 shrink-0" />
                    ) : (
                      <ChevronDown className="size-3.5 shrink-0" />
                    )}
                    <span className="truncate">{t("dockerContainerGroupUnassigned")}</span>
                    <span className="rounded bg-muted px-1 py-px text-[10px] tabular-nums">
                      {unassignedRunning}/{groupedContainers.unassigned.length}
                    </span>
                  </button>

                  {!isCollapsed && (
                    <div className="flex flex-col">
                      {groupedContainers.unassigned.map(container => (
                        <ContainerItem
                          key={container.id}
                          container={container}
                          serverId={serverId}
                          sessionId={sessionId}
                          dockerClient={dockerClient}
                          onRefresh={onRefresh}
                          onViewLogs={handleViewLogs}
                        />
                      ))}
                    </div>
                  )}
                </section>
              )
            })()}
          </div>
        )}
      </div>

      {/* Logs viewer */}
      {selectedContainer && (
        <ContainerLogs
          key={selectedContainer.id}
          open={logsOpen}
          onOpenChange={setLogsOpen}
          serverId={serverId}
          containerId={selectedContainer.id}
          containerName={selectedContainer.name}
          dockerClient={dockerClient}
        />
      )}

      <Dialog open={groupActionDialogOpen} onOpenChange={setGroupActionDialogOpen}>
        <DialogContent dismissOnEscape className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(32rem,calc(100dvh-2rem))] sm:max-w-xl`}>
          <FormDialogHeader
            title={groupActionInfo?.mode === "pull"
              ? t("dockerContainerGroupPullTitle")
              : t("dockerContainerGroupPullRestartTitle")}
            description={groupActionInfo && (
              groupActionInfo.mode === "pull"
                ? t("dockerContainerGroupPullDesc", { project: groupActionInfo.project })
                : t("dockerContainerGroupPullRestartDesc", { project: groupActionInfo.project })
            )}
          />

          <FormDialogBody>
            {groupActionInfo && (
              <>
                <div className="space-y-1.5 text-sm">
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">{t("dockerContainerGroupProjectLabel")}:</span>
                    <span className="min-w-0 break-all font-mono text-xs">{groupActionInfo.project}</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">{t("dockerComposeWorkDir")}:</span>
                    <span className="min-w-0 select-text break-all font-mono text-xs" title={groupActionInfo.workDir}>
                      {groupActionInfo.workDir}
                    </span>
                  </div>
                </div>

                <div>
                  <p className="mb-2 text-sm text-muted-foreground">{t("dockerUpdateCommandPreview")}:</p>
                  <div className="rounded-md border bg-muted/50 p-3">
                    <pre tabIndex={0} className="max-h-52 select-text overflow-auto whitespace-pre-wrap break-all font-mono text-xs leading-5">
                      {groupActionInfo.command}
                    </pre>
                  </div>
                </div>
              </>
            )}
          </FormDialogBody>

          <FormDialogFooter>
            <Button variant="outline" onClick={() => setGroupActionDialogOpen(false)}>
              {t("dockerUpdateCancel")}
            </Button>
            <Button onClick={handleConfirmGroupAction}>
              {groupActionInfo?.mode === "pull"
                ? t("dockerUpdateConfirm")
                : t("dockerUpdateRestartConfirm")}
            </Button>
          </FormDialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
