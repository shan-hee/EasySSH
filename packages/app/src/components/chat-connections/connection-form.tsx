import { useState, type FormEvent, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { Bot, Check, ExternalLink, Loader2, Shield, ShieldAlert, Sparkles } from "lucide-react"
import { CopyButton } from "@/components/automation/mcp-connection"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { DialogClose } from "@/components/ui/dialog"
import {
  FormDialogHint,
  FormDialogFooter,
  FormDialogHeader,
  FormDialogTabContent,
  FormDialogTabList,
  FormDialogTabs,
  FormDialogTabTrigger,
} from "@/components/ui/form-dialog"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import { chatConnectionsApi, type ChatConnection, type ChatConnectionInput } from "@/lib/api/chat-connections"
import { serversApi } from "@/lib/api/servers"
import { ServerScopePicker } from "@/components/servers/server-scope-picker"
import { getErrorMessage } from "@/lib/error-utils"
import { loadAllServers } from "@/lib/server-utils"
import { queryKeys } from "@/lib/query-keys"
import { cn } from "@/lib/utils"
import { SystemPromptEditor, systemPromptValid } from "./system-prompt-editor"
import { ChannelIcon } from "./channel-icon"

type Provider = ChatConnection["provider"]
const FEISHU_SCOPES = JSON.stringify({ scopes: { tenant: ["im:message.p2p_msg:readonly", "im:message.group_at_msg:readonly", "im:message:readonly", "im:message:send_as_bot", "contact:user.base:readonly", "im:chat:readonly"], user: [] } }, null, 2)

function FeishuSteps() {
  const { t } = useTranslation("chatConnections")
  const steps: [string, ReactNode][] = [
    ["create", <a key="console" href="https://open.feishu.cn/app" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs underline">{t("feishuConsole")}<ExternalLink className="size-3" /></a>],
    ["scopes", <CopyChip key="scopes" value={FEISHU_SCOPES} label={t("copyScopes")} />],
    ["events", <span key="events" className="flex flex-wrap gap-1.5"><CopyChip value="im.message.receive_v1" label="im.message.receive_v1" /><CopyChip value="card.action.trigger" label="card.action.trigger" /></span>],
    ["publish", null],
  ]
  return <ol className="space-y-3 rounded-md bg-surface-hover p-3">
    {steps.map(([key, action], index) => <li key={key} className="flex gap-2.5 text-sm">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-surface-selected text-xs font-medium tabular-nums text-foreground">{index + 1}</span>
      <div className="min-w-0 flex-1 space-y-1.5"><p>{t(`feishuSteps.${key}`)}</p>{action}</div>
    </li>)}
  </ol>
}

function CopyChip({ value, label }: { value: string; label: string }) {
  return <span className="inline-flex max-w-full items-center gap-1 rounded-md border bg-background pl-2 font-mono text-xs"><span className="truncate">{label}</span><CopyButton value={value} label={label} className="size-6" /></span>
}

export function ConnectionForm({
  connection,
  initialProvider,
  busy,
  setBusy,
  onSaved,
}: {
  connection?: ChatConnection
  initialProvider?: Provider
  busy: boolean
  setBusy: (busy: boolean) => void
  onSaved: (value: ChatConnection) => Promise<void>
}) {
  const { t } = useTranslation("chatConnections")
  const [provider, setProvider] = useState<Provider>(connection?.provider ?? initialProvider ?? "telegram")
  const [name, setName] = useState(connection?.name ?? "")
  const [token, setToken] = useState("")
  const [appId, setAppId] = useState(connection?.app_id ?? "")
  const [mode, setMode] = useState<ChatConnectionInput["permission_mode"]>(connection?.permission_mode ?? "readonly")
  const [serverIds, setServerIds] = useState<string[]>(connection?.server_ids ?? [])
  const [systemPrompt, setSystemPrompt] = useState(connection?.system_prompt ?? "")
  const [enabled, setEnabled] = useState(connection?.enabled ?? true)
  const { confirm, confirmDialog } = useConfirmDialog()
  const [step, setStep] = useState("bot")
  const [error, setError] = useState("")
  const sources = useQuery({ queryKey: queryKeys.chatConnections.servers, queryFn: () => loadAllServers((params) => serversApi.list(params)) })
  const scope = new Set(serverIds)
  const selectedServers = sources.data?.filter(server => scope.has(server.id)) ?? []
  const selectedServerIds = selectedServers.map(server => server.id)
  const missingScope = sources.isSuccess && selectedServerIds.length !== scope.size
  const nameTooLong = new TextEncoder().encode(name.trim()).length > 100

  const botReady =
    Boolean(name.trim()) &&
    !nameTooLong &&
    (Boolean(connection) || (Boolean(token.trim()) && (provider === "telegram" || Boolean(appId.trim()))))
  const accessReady = !missingScope && selectedServerIds.length > 0 && selectedServerIds.length <= 100 && sources.isSuccess
  const agentReady = systemPromptValid(systemPrompt, selectedServerIds)
  const agentConfigured = Boolean(systemPrompt.trim()) || !enabled
  const valid = botReady && accessReady && agentReady

  // When creating, only advance from Tab 1 -> Tab 2 if servers haven't been selected yet;
  // once required fields (bot + access) are valid, allow saving directly without forcing Tab 3.
  const shouldAdvance = !connection && step === "bot" && !valid
  const canProceed = shouldAdvance ? botReady : valid

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (shouldAdvance) {
      if (botReady) setStep("access")
      return
    }
    if (!botReady) {
      setStep("bot")
      return
    }
    if (!accessReady) {
      setStep("access")
      return
    }
    if (!agentReady) {
      setStep("agent")
      return
    }
    if (connection && !await confirm({ title: t("edit"), description: t("editStopsWork"), confirmText: t("save") })) return
    setBusy(true)
    setError("")
    try {
      // Each platform accepts only its own credential fields.
      const credentials = provider === "feishu" ? { app_id: appId.trim(), app_secret: token.trim() } : { token: token.trim() }
      const value = await chatConnectionsApi.save(connection?.id, {
        provider,
        name: name.trim(),
        ...credentials,
        permission_mode: mode,
        server_ids: selectedServerIds,
        system_prompt: systemPrompt,
        enabled,
      })
      setToken("")
      await onSaved(value)
    } catch (err) {
      setError(getErrorMessage(err, t("saveFailed")))
    } finally {
      setBusy(false)
    }
  }

  const hint = error || (
    nameTooLong ? t("nameTooLong") : !botReady ? t("formHintBotRequired")
    : missingScope ? t("missingScope") : !accessReady ? t("formHintServerRequired")
    : !agentReady ? t("promptInvalid") : connection ? t("editStopsWork") : t("formHintReady")
  )

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => void submit(event)}>
      {confirmDialog}
      <FormDialogHeader
        icon={<ChannelIcon provider={provider} size="md" />}
        title={connection ? t("edit") : t("create")}
        description={t(`providers.${provider}`)}
      />

      <FormDialogTabs value={step} onValueChange={setStep}>
        <FormDialogTabList ariaLabel={connection ? t("edit") : t("create")}>
          <FormDialogTabTrigger
            value="bot"
            icon={<Bot className="size-3.5" />}
            status={nameTooLong ? "error" : botReady ? "complete" : "none"}
            disabled={busy}
          >
            {t("sections.bot")}
          </FormDialogTabTrigger>
          <FormDialogTabTrigger
            value="access"
            icon={<Shield className="size-3.5" />}
            status={missingScope ? "error" : accessReady ? "complete" : "none"}
            badge={selectedServerIds.length > 0 ? selectedServerIds.length : undefined}
            disabled={busy}
          >
            {t("sections.access")}
          </FormDialogTabTrigger>
          <FormDialogTabTrigger
            value="agent"
            icon={<Sparkles className="size-3.5" />}
            status={!agentReady ? "error" : agentConfigured ? "configured" : "none"}
            disabled={busy}
          >
            {t("sections.agent")}
          </FormDialogTabTrigger>
        </FormDialogTabList>

        <FormDialogTabContent value="bot" disabled={busy}>
          {!connection && (
            <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label={t("platform")}>
              {(["telegram", "feishu"] as const).map((item) => {
                const selected = provider === item
                return (
                  <button
                    key={item}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => {
                      setProvider(item)
                      setToken("")
                    }}
                    className={cn(
                      "relative flex items-start gap-3 rounded-lg border p-3 text-left transition-colors",
                      selected
                        ? "border-primary bg-primary/[0.04] ring-1 ring-primary/15"
                        : "bg-card hover:border-foreground/20 hover:bg-muted/30",
                    )}
                  >
                    <ChannelIcon provider={item} size="md" />
                    <div className="min-w-0 flex-1 pr-4">
                      <div className="flex items-center gap-1">
                        <p className="text-sm font-medium text-foreground">{t(`providers.${item}`)}</p>
                        <FormDialogHint ariaLabel={t(`platformTagline.${item}`)}>{t(`platformTagline.${item}`)}</FormDialogHint>
                      </div>
                    </div>
                    <span
                      aria-hidden="true"
                      className={cn(
                        "absolute right-3 top-3 flex size-4 items-center justify-center rounded-full border transition-colors",
                        selected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-muted-foreground/30",
                      )}
                    >
                      {selected ? <Check className="size-2.5 stroke-[3]" /> : null}
                    </span>
                  </button>
                )
              })}
            </div>
          )}

          <FormDialogHint ariaLabel={t(`setupHelp.${provider}`)}>{t(`setupHelp.${provider}`)}</FormDialogHint>

          {provider === "feishu" && !connection && <FeishuSteps />}

          <div className="space-y-4 pt-1">
            <div className="space-y-1.5">
              <Label htmlFor="chat-name" className="text-xs">{t("name")}</Label>
              <Input
                id="chat-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                maxLength={100}
                aria-invalid={nameTooLong}
                className="h-9 bg-background"
                placeholder={t("namePlaceholder")}
              />
            </div>

            {provider === "telegram" ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <Label htmlFor="chat-token" className="text-xs">Bot Token</Label>
                    <FormDialogHint ariaLabel={t("tokenHelp")}>{t("tokenHelp")}</FormDialogHint>
                  </div>
                  <a href="https://t.me/BotFather" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                    {t("openBotFather")}
                    <ExternalLink className="size-3" />
                  </a>
                </div>
                <Input
                  id="chat-token"
                  type="password"
                  autoComplete="new-password"
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  required={!connection}
                  className="h-9 bg-background font-mono text-xs"
                  placeholder={connection ? t("keepToken") : "••••••••"}
                />
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {/* The application identifies the connection; switching apps needs a new connection. */}
                <div className="space-y-1.5">
                  <Label htmlFor="chat-app-id" className="text-xs">App ID</Label>
                  <Input
                    id="chat-app-id"
                    value={appId}
                    onChange={(event) => setAppId(event.target.value)}
                    required
                    disabled={!!connection}
                    className="h-9 bg-background font-mono text-xs"
                    placeholder="cli_…"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="chat-app-secret" className="text-xs">App Secret</Label>
                  <Input
                    id="chat-app-secret"
                    type="password"
                    autoComplete="new-password"
                    value={token}
                    onChange={(event) => setToken(event.target.value)}
                    required={!connection}
                    className="h-9 bg-background font-mono text-xs"
                    placeholder={connection ? t("keepSecret") : ""}
                  />
                </div>
              </div>
            )}
          </div>
        </FormDialogTabContent>

        <FormDialogTabContent value="access" disabled={busy}>
          <div className="space-y-2">
            <Label className="text-xs font-medium">{t("permissionMode")}</Label>
            <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label={t("permissionMode")}>
              {(["readonly", "balanced"] as const).map((item) => {
                const selected = mode === item
                const Icon = item === "balanced" ? ShieldAlert : Shield
                return (
                  <button
                    key={item}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setMode(item)}
                    className={cn(
                      "relative flex items-start gap-3 rounded-lg border p-3 text-left transition-colors",
                      selected
                        ? "border-primary bg-primary/[0.04] ring-1 ring-primary/15"
                        : "bg-card hover:border-foreground/20 hover:bg-muted/30",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-0.5 shrink-0",
                        item === "balanced"
                          ? "text-caution"
                          : "text-muted-foreground",
                      )}
                    >
                      <Icon className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1 pr-4">
                      <p className="text-sm font-medium text-foreground">{t(`modes.${item}`)}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{t(`modeHelp.${item}`)}</p>
                    </div>
                    <span
                      aria-hidden="true"
                      className={cn(
                        "absolute right-3 top-3 flex size-4 items-center justify-center rounded-full border transition-colors",
                        selected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-muted-foreground/30",
                      )}
                    >
                      {selected ? <Check className="size-2.5 stroke-[3]" /> : null}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-2 border-t border-divider pt-4">
            <div className="flex items-center gap-1">
              <Label className="text-xs font-medium">{t("servers")}</Label>
              <FormDialogHint ariaLabel={t("serversHelp")}>{t("serversHelp")}</FormDialogHint>
            </div>
            {missingScope && (
              <div role="alert" className="space-y-2 text-sm text-caution">
                <p>{t("missingScope")}</p>
                <Button type="button" size="sm" variant="outline" onClick={() => setServerIds(selectedServerIds)}>
                  {t("keepAvailable")}
                </Button>
              </div>
            )}
            {sources.isError && (
              <div role="alert" className="text-sm text-destructive">
                {t("loadFailed")}
                <Button type="button" variant="link" size="sm" onClick={() => void sources.refetch()}>{t("retry")}</Button>
              </div>
            )}
            {sources.isSuccess && !sources.data.length ? (
              <p className="rounded-xl border border-dashed p-4 text-center text-xs text-muted-foreground">{t("noServers")}</p>
            ) : (
              <ServerScopePicker
                servers={sources.data ?? []}
                value={selectedServerIds}
                loading={sources.isPending}
                disabled={busy || !sources.isSuccess}
                onChange={setServerIds}
              />
            )}
          </div>
        </FormDialogTabContent>

        <FormDialogTabContent value="agent" disabled={busy}>
          <div className="space-y-2">
            <Label htmlFor="chat-prompt" className="text-xs font-medium">{t("systemPrompt")}</Label>
            <SystemPromptEditor id="chat-prompt" value={systemPrompt} servers={selectedServers} disabled={busy} onChange={setSystemPrompt} />
          </div>
          <label className="flex items-center justify-between gap-3 border-t border-divider pt-4 text-sm">
            <span className="font-medium">{t("enabled")}</span>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </label>
        </FormDialogTabContent>
      </FormDialogTabs>

      <FormDialogFooter
        status={hint}
        statusTone={error ? "negative" : valid && connection ? "caution" : "muted"}
        statusRole={error ? "alert" : "status"}
      >
        <DialogClose asChild>
          <Button type="button" variant="outline" size="sm" disabled={busy}>
            {t("common:cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" size="sm" disabled={busy || !canProceed}>
          {busy ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
          {busy ? t("saving") : shouldAdvance ? t("nextStep") : t("save")}
        </Button>
      </FormDialogFooter>
    </form>
  )
}
