import { useId, useMemo, useState, type FormEvent } from "react"
import { useQuery, useQueryClient } from "@easyssh/app/providers/query-provider"
import { useTranslation } from "react-i18next"
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Folder,
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  Server as ServerIcon,
  ShieldAlert,
  ShieldCheck,
  Tag,
  Zap,
} from "lucide-react"
import { toast, type Server } from "@easyssh/app/desktop"
import { ListScroll } from "@easyssh/app/components/ui/scroll-area"
import { Button } from "@easyssh/app/components/ui/button"
import { Badge } from "@easyssh/app/components/ui/badge"
import { Checkbox } from "@easyssh/app/components/ui/checkbox"
import { Input, SearchInput } from "@easyssh/app/components/ui/input"
import { Dialog, DialogClose, DialogContent } from "@easyssh/app/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogFooter,
  FormDialogHint,
  FormDialogHeader,
  FormDialogTabContent,
  FormDialogTabList,
  FormDialogTabs,
  FormDialogTabTrigger,
} from "@easyssh/app/components/ui/form-dialog"
import { useCopyToClipboard } from "@easyssh/app/hooks/use-copy-to-clipboard"
import { getErrorMessage } from "@easyssh/app/lib/error-utils"
import { queryKeys } from "@easyssh/app/lib/query-keys"
import { formatHostPort, loadAllServers } from "@easyssh/app/lib/server-utils"
import { cn } from "@easyssh/app/lib/utils"
import { createDesktopServerApi } from "../adapters/desktop-server-api"
import {
  MCP_CLIENT_APPS,
  desktopMCPApi,
  type DesktopMCPClient,
  type DesktopMCPClientCreated,
  type DesktopMCPServerScope,
  type MCPClientAppId,
  type MCPPermissionMode,
  type MCPServerScopeType,
} from "../adapters/desktop-mcp-api"
import { extractLocalGroupsAndTags, resolveScopedLocalServers } from "./mcp-helpers"
import { MCPClientSetupPanel } from "./mcp-client-setup"

const EXPIRY_DAY_PRESETS = [7, 30, 90, 180, 365] as const

type ExpiryChoice = "permanent" | "keep" | "custom" | (typeof EXPIRY_DAY_PRESETS)[number]

const PERMISSION_MODES: Array<{
  value: MCPPermissionMode
  icon: typeof Eye
}> = [
  { value: "read_only", icon: Eye },
  { value: "ask", icon: ShieldCheck },
  { value: "full_control", icon: ShieldAlert },
]

export function MCPClientDialog({
  open,
  editing,
  executablePath,
  onOpenChange,
}: {
  open: boolean
  editing: DesktopMCPClient | null
  executablePath: string
  onOpenChange: (open: boolean) => void
}) {
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState<DesktopMCPClientCreated | null>(null)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next)
      }}
    >
      <DialogContent
        showCloseButton={!busy}
        dismissOnEscape={!busy}
        onExitComplete={() => setCreated(null)}
        className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(40rem,calc(100dvh-2rem))] sm:max-w-2xl [--wails-draggable:no-drag]`}
      >
        {created ? (
          <MCPClientCreatedStep
            created={created}
            executablePath={executablePath}
            onDone={() => onOpenChange(false)}
          />
        ) : (
          <MCPClientForm
            key={editing?.id ?? "new"}
            editing={editing}
            busy={busy}
            setBusy={setBusy}
            onCreated={setCreated}
            onUpdated={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function MCPClientForm({
  editing,
  busy,
  setBusy,
  onCreated,
  onUpdated,
}: {
  editing: DesktopMCPClient | null
  busy: boolean
  setBusy: (busy: boolean) => void
  onCreated: (created: DesktopMCPClientCreated) => void
  onUpdated: () => void
}) {
  const { t } = useTranslation("desktopMcp")
  const queryClient = useQueryClient()
  const formId = useId()
  const serverApi = useMemo(() => createDesktopServerApi(), [])
  const [activeTab, setActiveTab] = useState("quick")

  const localSourcesQuery = useQuery({
    queryKey: queryKeys.desktopMcp.servers,
    queryFn: async () => {
      const [servers, groups] = await Promise.all([
        loadAllServers((params) => serverApi.list(params)),
        serverApi.groups.list().catch(() => []),
      ])
      return { servers, groups }
    },
    staleTime: 15_000,
  })

  const localServers = localSourcesQuery.data?.servers ?? []
  const localGroups = localSourcesQuery.data?.groups ?? []
  const { groupOptions, tagOptions } = useMemo(
    () => extractLocalGroupsAndTags(localServers, localGroups),
    [localGroups, localServers],
  )

  const [clientApp, setClientApp] = useState<MCPClientAppId | undefined>(editing?.client_app)
  const [name, setName] = useState(editing?.name ?? "")
  const [permissionMode, setPermissionMode] = useState<MCPPermissionMode>(
    editing?.permission_mode ?? "ask",
  )
  const [scopeType, setScopeType] = useState<MCPServerScopeType>(
    editing?.scope.type ?? "all",
  )
  const [selectedServerIds, setSelectedServerIds] = useState<string[]>(
    editing?.scope.server_ids ?? [],
  )
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>(
    editing?.scope.group_ids ?? [],
  )
  const [selectedTags, setSelectedTags] = useState<string[]>(editing?.scope.tags ?? [])
  const [serverSearch, setServerSearch] = useState("")

  const [expiryChoice, setExpiryChoice] = useState<ExpiryChoice>(() => {
    if (editing) {
      return editing.expires_at ? "keep" : "permanent"
    }
    return "permanent"
  })
  const [customDate, setCustomDate] = useState(() => {
    if (editing?.expires_at) {
      const date = new Date(editing.expires_at)
      if (!Number.isNaN(date.getTime())) {
        return date.toISOString().slice(0, 10)
      }
    }
    return ""
  })

  const scope: DesktopMCPServerScope = useMemo(() => {
    if (scopeType === "all") return { type: "all" }
    if (scopeType === "servers") return { type: "servers", server_ids: selectedServerIds }
    return {
      type: "groups_and_tags",
      group_ids: selectedGroupIds,
      tags: selectedTags,
    }
  }, [scopeType, selectedGroupIds, selectedServerIds, selectedTags])

  const matchedServers = useMemo(
    () => resolveScopedLocalServers(localServers, scope),
    [localServers, scope],
  )

  const filteredServers = useMemo(() => {
    const needle = serverSearch.trim().toLowerCase()
    if (!needle) return localServers
    return localServers.filter((server) =>
      [server.name, server.host, server.username, server.group, ...(server.tags ?? [])].some(
        (value) => value?.toLowerCase().includes(needle),
      ),
    )
  }, [localServers, serverSearch])

  const trimmedName = name.trim()
  const nameTooLong = new TextEncoder().encode(trimmedName).length > 100
  const scopeInvalid =
    (scopeType === "servers" && selectedServerIds.length === 0) ||
    (scopeType === "groups_and_tags" &&
      selectedGroupIds.length === 0 &&
      selectedTags.length === 0)

  const resolvedExpiresAt = useMemo((): { valid: boolean; value: string | null } => {
    if (expiryChoice === "permanent") return { valid: true, value: null }
    if (expiryChoice === "keep") return { valid: true, value: editing?.expires_at ?? null }
    if (expiryChoice === "custom") {
      if (!customDate) return { valid: false, value: null }
      const endOfDay = new Date(`${customDate}T23:59:59`)
      if (Number.isNaN(endOfDay.getTime()) || endOfDay.getTime() <= Date.now()) {
        return { valid: false, value: null }
      }
      return { valid: true, value: endOfDay.toISOString() }
    }
    return {
      valid: true,
      value: new Date(Date.now() + expiryChoice * 86_400_000).toISOString(),
    }
  }, [customDate, editing?.expires_at, expiryChoice])

  const canSubmit =
    !busy &&
    Boolean(trimmedName) &&
    !nameTooLong &&
    !scopeInvalid &&
    resolvedExpiresAt.valid

  const expiryBadge =
    expiryChoice === "permanent"
      ? t("dialog.expiryPermanent")
      : expiryChoice === "keep"
        ? t("dialog.expiryKeepCurrent")
        : expiryChoice === "custom"
          ? customDate || t("dialog.expiryCustom")
          : t("dialog.expiryDays", { count: expiryChoice })

  const toggleItem = (list: string[], value: string) =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value]

  const handleSelectPreset = (app: MCPClientAppId) => {
    const nextApp = clientApp === app ? undefined : app
    setClientApp(nextApp)
    if (nextApp && !editing) {
      const currentIsPreset = MCP_CLIENT_APPS.some(
        (item) => t(`setup.clients.${item}`) === name.trim(),
      )
      if (!name.trim() || currentIsPreset) {
        setName(t(`setup.clients.${nextApp}`))
      }
    }
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (!trimmedName || nameTooLong) {
      setActiveTab("quick")
      return
    }
    if (scopeInvalid) {
      setActiveTab("scope")
      return
    }
    if (!resolvedExpiresAt.valid) {
      setActiveTab("expiry")
      return
    }
    setBusy(true)
    try {
      const payload = {
        name: trimmedName,
        client_app: clientApp,
        permission_mode: permissionMode,
        scope,
        expires_at: resolvedExpiresAt.value,
      }
      if (editing) {
        await desktopMCPApi.updateClient(editing.id, payload)
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.desktopMcp.clients }),
          queryClient.invalidateQueries({ queryKey: queryKeys.desktopMcp.status }),
        ])
        toast.success(t("dialog.updateSuccess"))
        onUpdated()
      } else {
        const result = await desktopMCPApi.createClient(payload)
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.desktopMcp.clients }),
          queryClient.invalidateQueries({ queryKey: queryKeys.desktopMcp.status }),
        ])
        onCreated(result)
      }
    } catch (error) {
      toast.error(
        getErrorMessage(error, t(editing ? "dialog.updateFailed" : "dialog.createFailed")),
      )
    } finally {
      setBusy(false)
    }
  }

  const hasWarning = nameTooLong || scopeInvalid || !resolvedExpiresAt.valid
  const footerStatus = !trimmedName ? (
    t("dialog.nameRequired")
  ) : nameTooLong ? (
    t("dialog.nameTooLong")
  ) : scopeInvalid ? (
    t("dialog.selectScopeHint")
  ) : !resolvedExpiresAt.valid ? (
    t("dialog.expiryCustomInvalid")
  ) : (
    <span className="tabular-nums">
      {t("dialog.matchedServersPreview", { count: matchedServers.length })} ·{" "}
      {t(`modes.${permissionMode}.short`)} · {expiryBadge}
    </span>
  )

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="flex min-h-0 flex-1 flex-col">
      <FormDialogHeader
        icon={editing ? <Pencil className="size-4" /> : <KeyRound className="size-4" />}
        title={editing ? t("dialog.editTitle", { name: editing.name }) : t("dialog.createTitle")}
        description={editing ? t("dialog.editDescription") : t("dialog.createDescription")}
      />

      <FormDialogTabs value={activeTab} onValueChange={setActiveTab}>
        <FormDialogTabList ariaLabel={editing ? t("dialog.editTitle", { name: editing.name }) : t("dialog.createTitle")}>
          <FormDialogTabTrigger
            value="quick"
            icon={<Zap className="size-3.5" />}
            status={nameTooLong ? "error" : trimmedName ? "complete" : "none"}
            disabled={busy}
          >
            {t("dialog.tabs.quick")}
          </FormDialogTabTrigger>
          <FormDialogTabTrigger
            value="scope"
            icon={<ServerIcon className="size-3.5" />}
            status={scopeInvalid ? "error" : scopeType !== "all" ? "configured" : "none"}
            badge={matchedServers.length}
            disabled={busy}
          >
            {t("dialog.tabs.scope")}
          </FormDialogTabTrigger>
          <FormDialogTabTrigger
            value="expiry"
            icon={<Clock className="size-3.5" />}
            status={!resolvedExpiresAt.valid ? "error" : expiryChoice !== "permanent" && expiryChoice !== "keep" ? "configured" : "none"}
            badge={expiryBadge}
            disabled={busy}
          >
            {t("dialog.tabs.expiry")}
          </FormDialogTabTrigger>
        </FormDialogTabList>

        <FormDialogTabContent value="quick" disabled={busy}>
          {/* Client preset & name */}
          <section className="space-y-3">
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                {t("dialog.clientPresetLabel")}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {MCP_CLIENT_APPS.map((app) => {
                  const selected = clientApp === app
                  return (
                    <button
                      key={app}
                      type="button"
                      disabled={busy}
                      aria-pressed={selected}
                      onClick={() => handleSelectPreset(app)}
                      className={cn(
                        "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                        selected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "bg-background text-muted-foreground hover:border-foreground/20 hover:text-foreground",
                      )}
                    >
                      {t(`setup.clients.${app}`)}
                    </button>
                  )
                })}
              </div>
            </div>

            <label className="block space-y-1.5 text-xs">
              <span className="font-medium text-foreground">{t("dialog.nameLabel")}</span>
              <Input
                maxLength={100}
                value={name}
                disabled={busy}
                placeholder={t("dialog.namePlaceholder")}
                className="h-9 bg-background text-sm"
                aria-invalid={nameTooLong}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
          </section>

          {/* Permission Mode */}
          <section className="space-y-2.5 border-t border-divider pt-4" aria-labelledby={`${formId}-mode`}>
            <h3 id={`${formId}-mode`} className="text-xs font-medium text-foreground">
              {t("dialog.modeLabel")}
            </h3>
            <div className="grid gap-2 sm:grid-cols-3">
              {PERMISSION_MODES.map(({ value, icon: Icon }) => {
                const selected = permissionMode === value
                return (
                  <label
                    key={value}
                    className={cn(
                      "relative flex cursor-pointer flex-col gap-1.5 rounded-lg border p-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring",
                      selected
                        ? "border-primary bg-primary/[0.04] ring-1 ring-primary/15"
                        : "bg-card hover:border-foreground/20 hover:bg-muted/30",
                    )}
                  >
                    <input
                      type="radio"
                      name={`${formId}-mode`}
                      value={value}
                      checked={selected}
                      disabled={busy}
                      className="sr-only"
                      onChange={() => setPermissionMode(value)}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                        <Icon
                          className={cn(
                            "size-3.5 shrink-0",
                            value === "full_control"
                              ? "text-negative"
                              : value === "ask"
                                ? "text-caution"
                                : "text-muted-foreground",
                          )}
                        />
                        <span>{t(`modes.${value}.label`)}</span>
                        <FormDialogHint ariaLabel={t(`modes.${value}.description`)}>{t(`modes.${value}.description`)}</FormDialogHint>
                      </span>
                      {value === "ask" ? (
                        <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal">
                          {t("modes.ask.badge")}
                        </Badge>
                      ) : null}
                    </div>
                  </label>
                )
              })}
            </div>
            <div className="flex items-center gap-1.5">
              <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <FormDialogHint ariaLabel={t("dialog.securityGuard")}>{t("dialog.securityGuard")}</FormDialogHint>
            </div>
          </section>
        </FormDialogTabContent>

        <FormDialogTabContent value="scope" disabled={busy}>
          <section className="space-y-3" aria-labelledby={`${formId}-scope`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id={`${formId}-scope`} className="text-xs font-medium text-foreground">
                {t("dialog.scopeLabel")}
              </h3>
              <FormDialogHint ariaLabel={t("dialog.scopeLocalOnly")}>{t("dialog.scopeLocalOnly")}</FormDialogHint>
            </div>

            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-labelledby={`${formId}-scope`}>
              {(["all", "servers", "groups_and_tags"] as const).map((type) => {
                const selected = scopeType === type
                return (
                  <button
                    key={type}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={busy}
                    onClick={() => setScopeType(type)}
                    className={cn(
                      "rounded-md border px-3 py-1.5 text-xs font-medium transition-colors",
                      selected
                        ? "border-primary bg-primary text-primary-foreground"
                        : "bg-background text-muted-foreground hover:border-foreground/20 hover:text-foreground",
                    )}
                  >
                    {t(`dialog.scopeTypes.${type}`)}
                  </button>
                )
              })}
            </div>

            {scopeType === "all" ? (
              <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/35 px-3.5 py-3 text-xs">
                <FormDialogHint ariaLabel={t("dialog.scopeTypes.allHint")}>{t("dialog.scopeTypes.allHint")}</FormDialogHint>
                <span className="shrink-0 font-medium tabular-nums text-foreground">
                  {t("dialog.matchedServersPreview", { count: localServers.length })}
                </span>
              </div>
            ) : scopeType === "servers" ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <SearchInput
                    className="h-8 flex-1"
                    value={serverSearch}
                    placeholder={t("dialog.serverSearchPlaceholder")}
                    aria-label={t("dialog.serverSearchPlaceholder")}
                    onChange={(event) => setServerSearch(event.target.value)}
                  />
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {t("dialog.selectedServersCount", { count: selectedServerIds.length })}
                  </span>
                  {localServers.length > 0 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() =>
                        setSelectedServerIds(
                          selectedServerIds.length === localServers.length
                            ? []
                            : localServers.map((s) => s.id),
                        )
                      }
                    >
                      {selectedServerIds.length === localServers.length
                        ? t("dialog.clearSelection")
                        : t("dialog.selectAllServers")}
                    </Button>
                  ) : null}
                </div>

                <div className="rounded-lg border border-divider">
                  {localServers.length === 0 ? (
                    <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                      {t("dialog.noLocalServers")}
                    </p>
                  ) : filteredServers.length === 0 ? (
                    <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                      {t("dialog.noMatchingServers")}
                    </p>
                  ) : (
                    <ListScroll className="max-h-72" contentClassName="divide-y divide-divider">
                      {filteredServers.map((server: Server) => {
                        const checked = selectedServerIds.includes(server.id)
                        return (
                          <label
                            key={server.id}
                            className="flex cursor-pointer items-center gap-3 px-3 py-2 text-xs transition-colors hover:bg-surface-hover"
                          >
                            <Checkbox
                              checked={checked}
                              disabled={busy}
                              onCheckedChange={() =>
                                setSelectedServerIds((prev) => toggleItem(prev, server.id))
                              }
                            />
                            <ServerIcon className="size-3.5 shrink-0 text-muted-foreground" />
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-medium text-foreground">
                                {server.name || server.host}
                              </div>
                              <div className="truncate font-mono text-[11px] text-muted-foreground">
                                {server.username}@{formatHostPort(server.host, server.port)}
                                {server.group ? ` · ${server.group}` : ""}
                              </div>
                            </div>
                            {server.tags && server.tags.length > 0 ? (
                              <div className="hidden shrink-0 flex-wrap gap-1 sm:flex">
                                {server.tags.slice(0, 2).map((tag) => (
                                  <Badge key={tag} variant="secondary" className="h-5 px-1.5 text-[10px] font-normal">
                                    {tag}
                                  </Badge>
                                ))}
                              </div>
                            ) : null}
                          </label>
                        )
                      })}
                    </ListScroll>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-3 rounded-lg border border-divider p-3.5">
                {/* Groups */}
                <div className="space-y-2">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <Folder className="size-3.5 text-muted-foreground" />
                    {t("dialog.groupsLabel")}
                  </span>
                  {groupOptions.length === 0 ? (
                    <p className="text-xs text-muted-foreground">{t("dialog.noGroups")}</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {groupOptions.map((group) => {
                        const selected = selectedGroupIds.includes(group.id)
                        return (
                          <button
                            key={group.id}
                            type="button"
                            disabled={busy}
                            aria-pressed={selected}
                            onClick={() =>
                              setSelectedGroupIds((prev) => toggleItem(prev, group.id))
                            }
                            className={cn(
                              "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors",
                              selected
                                ? "border-primary bg-primary text-primary-foreground"
                                : "bg-background text-foreground hover:border-foreground/25",
                            )}
                          >
                            {selected ? <Check className="size-3" /> : null}
                            <span>{group.name}</span>
                            <span className="opacity-70 tabular-nums">{group.count}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* Tags */}
                <div className="space-y-2 border-t border-divider pt-3">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <Tag className="size-3.5 text-muted-foreground" />
                    {t("dialog.tagsLabel")}
                  </span>
                  {tagOptions.length === 0 ? (
                    <p className="text-xs text-muted-foreground">{t("dialog.noTags")}</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {tagOptions.map((item) => {
                        const selected = selectedTags.includes(item.tag)
                        return (
                          <button
                            key={item.tag}
                            type="button"
                            disabled={busy}
                            aria-pressed={selected}
                            onClick={() => setSelectedTags((prev) => toggleItem(prev, item.tag))}
                            className={cn(
                              "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors",
                              selected
                                ? "border-primary bg-primary text-primary-foreground"
                                : "bg-background text-foreground hover:border-foreground/25",
                            )}
                          >
                            {selected ? <Check className="size-3" /> : null}
                            <span>{item.tag}</span>
                            <span className="opacity-70 tabular-nums">{item.count}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                <div className="border-t border-divider pt-2.5 text-xs tabular-nums text-muted-foreground">
                  {t("dialog.matchedServersPreview", { count: matchedServers.length })}
                </div>
              </div>
            )}
          </section>
        </FormDialogTabContent>

        <FormDialogTabContent value="expiry" disabled={busy}>
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">{t("dialog.expiryLabel")}</span>
              {editing?.expires_at && expiryChoice === "keep" ? (
                <span className="text-xs tabular-nums text-muted-foreground">
                  {t("dialog.expiryKeepHint", {
                    date: new Date(editing.expires_at).toLocaleString(),
                  })}
                </span>
              ) : null}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {editing?.expires_at ? (
                <button
                  type="button"
                  disabled={busy}
                  aria-pressed={expiryChoice === "keep"}
                  onClick={() => setExpiryChoice("keep")}
                  className={cn(
                    "rounded-md border px-3 py-1.5 text-xs font-medium transition-colors",
                    expiryChoice === "keep"
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-background text-muted-foreground hover:border-foreground/20 hover:text-foreground",
                  )}
                >
                  {t("dialog.expiryKeepCurrent")}
                </button>
              ) : null}
              <button
                type="button"
                disabled={busy}
                aria-pressed={expiryChoice === "permanent"}
                onClick={() => setExpiryChoice("permanent")}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-xs font-medium transition-colors",
                  expiryChoice === "permanent"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground hover:border-foreground/20 hover:text-foreground",
                )}
              >
                {t("dialog.expiryPermanent")}
              </button>
              {EXPIRY_DAY_PRESETS.map((days) => (
                <button
                  key={days}
                  type="button"
                  disabled={busy}
                  aria-pressed={expiryChoice === days}
                  onClick={() => setExpiryChoice(days)}
                  className={cn(
                    "rounded-md border px-3 py-1.5 text-xs font-medium tabular-nums transition-colors",
                    expiryChoice === days
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-background text-muted-foreground hover:border-foreground/20 hover:text-foreground",
                  )}
                >
                  {t("dialog.expiryDays", { count: days })}
                </button>
              ))}
              <button
                type="button"
                disabled={busy}
                aria-pressed={expiryChoice === "custom"}
                onClick={() => setExpiryChoice("custom")}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-xs font-medium transition-colors",
                  expiryChoice === "custom"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground hover:border-foreground/20 hover:text-foreground",
                )}
              >
                {t("dialog.expiryCustom")}
              </button>
            </div>

            {expiryChoice === "custom" ? (
              <div className="max-w-xs pt-1">
                <Input
                  type="date"
                  value={customDate}
                  disabled={busy}
                  min={new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}
                  className="h-9 bg-background text-xs tabular-nums"
                  onChange={(event) => setCustomDate(event.target.value)}
                />
              </div>
            ) : null}
          </section>
        </FormDialogTabContent>
      </FormDialogTabs>

      <FormDialogFooter
        status={footerStatus}
        statusTone={hasWarning ? "caution" : "muted"}
      >
        <DialogClose asChild>
          <Button type="button" variant="outline" size="sm" disabled={busy}>
            {t("common:cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" size="sm" disabled={!canSubmit}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
          {editing
            ? busy
              ? t("dialog.saving")
              : t("dialog.saveSubmit")
            : busy
              ? t("dialog.creating")
              : t("dialog.createSubmit")}
        </Button>
      </FormDialogFooter>
    </form>
  )
}

function MCPClientCreatedStep({
  created,
  executablePath,
  onDone,
}: {
  created: DesktopMCPClientCreated
  executablePath: string
  onDone: () => void
}) {
  const { t } = useTranslation("desktopMcp")
  const [revealed, setRevealed] = useState(false)
  const { isCopied, copyToClipboard } = useCopyToClipboard({ copiedDuration: 2000 })

  return (
    <>
      <FormDialogHeader
        icon={
          <span className="flex size-8 items-center justify-center rounded-md bg-positive/10 text-positive">
            <CheckCircle2 className="size-4" />
          </span>
        }
        title={t("dialog.createdTitle")}
        description={t("dialog.createdHint")}
      />

      <FormDialogBody contentClassName="space-y-5">
        <section className="space-y-1.5">
          <span className="text-xs font-medium text-muted-foreground">
            {t("dialog.credentialLabel")}
          </span>
          <div className="flex items-center gap-2 rounded-md border border-divider bg-muted/35 py-2 pl-3 pr-2">
            <code className="min-w-0 flex-1 break-all font-mono text-xs text-foreground">
              {revealed ? created.credential : "••••••••••••••••••••••••"}
            </code>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 gap-1 px-2 text-xs"
              aria-pressed={revealed}
              onClick={() => setRevealed((prev) => !prev)}
            >
              {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              {t(revealed ? "dialog.hide" : "dialog.reveal")}
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={t("dialog.copyCredential")}
              title={t("dialog.copyCredential")}
              onClick={() => {
                void copyToClipboard(created.credential).catch(() =>
                  toast.error(t("setup.copyFailed")),
                )
              }}
            >
              {isCopied ? <Check className="size-4 text-positive" /> : <Copy className="size-4" />}
            </Button>
          </div>
        </section>

        <MCPClientSetupPanel
          clients={[created.client]}
          executablePath={executablePath}
          initialApp={created.client.client_app ?? "codex"}
          initialClientId={created.client.id}
          fixedClient
          compact
        />
      </FormDialogBody>

      <FormDialogFooter>
        <Button type="button" size="sm" onClick={onDone}>
          {t("dialog.done")}
        </Button>
      </FormDialogFooter>
    </>
  )
}
