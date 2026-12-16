import { useState, type FormEvent, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { Check, ExternalLink, Loader2, Shield, ShieldAlert } from "lucide-react"
import { CopyButton } from "@/components/automation/mcp-connection"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { DialogClose, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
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

function FormTab({ value, busy, children }: { value: string; busy: boolean; children: ReactNode }) {
  return <TabsContent value={value} className="mt-4 min-h-0 overflow-y-auto pb-4 pl-0.5 pr-1"><fieldset disabled={busy} className="min-w-0 space-y-4 px-1">{children}</fieldset></TabsContent>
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
  const valid = botReady && accessReady && agentReady

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (!connection && step !== "agent") {
      setStep(step === "bot" && botReady ? "access" : accessReady && botReady ? "agent" : step)
      return
    }
    if (!valid) return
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

  const stepTabs = [
    { key: "bot" as const, step: 1, done: botReady, badge: null as number | null },
    { key: "access" as const, step: 2, done: accessReady, badge: selectedServerIds.length > 0 ? selectedServerIds.length : null },
    { key: "agent" as const, step: 3, done: agentReady && accessReady, badge: null as number | null },
  ]

  const hint = error || (
    nameTooLong ? t("nameTooLong") : !botReady ? t("formHintBotRequired")
    : missingScope ? t("missingScope") : !accessReady ? t("formHintServerRequired")
    : !agentReady ? t("promptInvalid") : connection ? t("editStopsWork") : ""
  )
  const next = !connection && step !== "agent"
  const canProceed = next ? step === "bot" ? botReady : botReady && accessReady : valid

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => void submit(event)}>
      {confirmDialog}
      <DialogHeader className="shrink-0 border-b border-divider px-6 py-4 pr-12">
        <div className="flex items-start gap-3">
          <ChannelIcon provider={provider} size="md" />
          <div className="min-w-0 flex-1 text-left">
            <DialogTitle className="text-base">{connection ? t("edit") : t("create")}</DialogTitle>
            <DialogDescription className="mt-0.5 text-xs">
              {connection ? t(`platformTagline.${provider}`) : t("createDescription")}
            </DialogDescription>
          </div>
        </div>
      </DialogHeader>

      <Tabs value={step} onValueChange={setStep} className="min-h-0 flex-1 overflow-hidden px-4 pt-4 sm:px-6">
        <TabsList className="grid h-auto w-full shrink-0 grid-cols-3 p-1" aria-label={connection ? t("edit") : t("create")}>
          {stepTabs.map(({ key, step, done, badge }) => (
            <TabsTrigger key={key} disabled={busy} value={key} className="gap-1.5 whitespace-normal py-1.5 text-xs sm:text-sm">
              <span
                className={cn(
                  "hidden shrink-0 items-center justify-center text-xs font-semibold sm:flex",
                  done
                    ? "text-positive"
                    : "text-muted-foreground",
                )}
              >
                {done ? <Check className="size-2.5 stroke-[3]" /> : step}
              </span>
              <span>{t(`sections.${key}`)}</span>
              {badge !== null ? (
                <span className="text-xs tabular-nums text-muted-foreground">
                  {badge}
                </span>
              ) : null}
            </TabsTrigger>
          ))}
        </TabsList>

        <FormTab value="bot" busy={busy}>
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
                      <p className="text-sm font-medium text-foreground">{t(`providers.${item}`)}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{t(`platformTagline.${item}`)}</p>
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

          <p className="text-xs leading-5 text-muted-foreground">{t(`setupHelp.${provider}`)}</p>

          {provider === "feishu" && !connection && <FeishuSteps />}

          <div className="space-y-4 pt-1">
            <div className="space-y-1.5">
              <Label htmlFor="chat-name" className="text-xs">
                {t("name")}
                <span aria-hidden="true" className="ml-0.5 text-negative">*</span>
              </Label>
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
                  <Label htmlFor="chat-token" className="text-xs">
                    Bot Token
                    {!connection && <span aria-hidden="true" className="ml-0.5 text-negative">*</span>}
                  </Label>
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
                <p className="text-xs leading-5 text-muted-foreground">{t("tokenHelp")}</p>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {/* The application identifies the connection; switching apps needs a new connection. */}
                <div className="space-y-1.5">
                  <Label htmlFor="chat-app-id" className="text-xs">
                    App ID
                    <span aria-hidden="true" className="ml-0.5 text-negative">*</span>
                  </Label>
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
                  <Label htmlFor="chat-app-secret" className="text-xs">
                    App Secret
                    {!connection && <span aria-hidden="true" className="ml-0.5 text-negative">*</span>}
                  </Label>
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
        </FormTab>

        <FormTab value="access" busy={busy}>
          <div className="space-y-2">
            <Label className="text-sm font-medium">{t("permissionMode")}</Label>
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

          <div className="space-y-2">
            <div>
              <Label className="text-sm font-medium">{t("servers")}</Label>
              <p className="mt-0.5 text-xs text-muted-foreground">{t("serversHelp")}</p>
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
        </FormTab>

        <FormTab value="agent" busy={busy}>
          <div className="space-y-2">
            <Label htmlFor="chat-prompt" className="text-xs font-medium">{t("systemPrompt")}</Label>
            <SystemPromptEditor id="chat-prompt" value={systemPrompt} servers={selectedServers} disabled={busy} onChange={setSystemPrompt} />
          </div>
          <label className="flex items-center justify-between gap-3 pt-3 text-sm">
            <span className="font-medium">{t("enabled")}</span>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </label>
        </FormTab>
      </Tabs>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-divider px-4 py-3 sm:px-6">
        {hint && (
          <p role={error ? "alert" : "status"} className={cn("max-h-24 min-w-0 flex-1 basis-52 overflow-y-auto break-words text-xs leading-5",
            error ? "text-negative" : valid && connection ? "text-caution" : "text-muted-foreground")}>
            {hint}
          </p>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <DialogClose asChild>
            <Button type="button" variant="outline" size="sm" disabled={busy}>
              {t("common:cancel")}
            </Button>
          </DialogClose>
          <Button type="submit" size="sm" disabled={busy || !canProceed}>
            {busy ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
            {busy ? t("saving") : next ? t("nextStep") : t("save")}
          </Button>
        </div>
      </div>
    </form>
  )
}
