import { useState } from "react"
import { useTranslation } from "react-i18next"
import { ChevronRight, Plus, Trash2, TriangleAlert } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { defaultTokenFineGrainedPolicy } from "@/lib/ai-mcp-preview"
import type { Action } from "@/lib/api/grants"
import type {
  ContainerAction,
  ContainerMatchKind,
  ContainerScopeRule,
  EnvironmentPolicyMap,
  PathScopeMode,
  PathScopeRule,
} from "@/lib/ai-mcp-preview"

const ENV_KEYS: (keyof EnvironmentPolicyMap)[] = ["production", "staging", "development", "unclassified"]
const ENV_CAP_ACTIONS: Action[] = [
  "monitor.read",
  "docker.read",
  "docker.manage",
  "files.list",
  "files.read",
  "files.write",
  "files.delete",
  "scripts.execute",
  "terminal.connect",
]
const PATH_ACTIONS: PathScopeRule["actions"] = ["files.list", "files.read", "files.write", "files.delete"]
const CONTAINER_SAFE_ACTIONS: ContainerAction[] = ["start", "stop", "restart", "pause", "unpause"]

export function TokenFineGrainedScopes({
  open,
  selectedActions,
  disabled,
  onOpenChange,
}: {
  open: boolean
  selectedActions: Action[]
  disabled?: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("automation")
  const [value, setPolicy] = useState(defaultTokenFineGrainedPolicy)
  const [newPath, setNewPath] = useState("")
  const [newPathMode, setNewPathMode] = useState<PathScopeMode>("allow")
  const [newContainerPattern, setNewContainerPattern] = useState("")
  const [newContainerMatch, setNewContainerMatch] = useState<ContainerMatchKind>("project")

  const hasShell = selectedActions.includes("terminal.connect")
  const hasDockerManage = selectedActions.includes("docker.manage")

  const toggleEnvAction = (env: keyof EnvironmentPolicyMap, action: Action) => {
    const current = value.environment_policy[env]
    const next = current.includes(action)
      ? current.filter((item) => item !== action)
      : [...current, action]
    setPolicy({
      ...value,
      environment_policy: {
        ...value.environment_policy,
        [env]: next,
      },
    })
  }

  const addPathRule = () => {
    const cleaned = newPath.trim()
    if (!cleaned.startsWith("/")) return
    const rule: PathScopeRule = {
      id: `path-${Date.now()}`,
      server_id: "*",
      path: cleaned,
      mode: newPathMode,
      actions: [...PATH_ACTIONS],
    }
    setPolicy({ ...value, path_scopes: [...value.path_scopes, rule] })
    setNewPath("")
  }

  const removePathRule = (id: string) => {
    setPolicy({ ...value, path_scopes: value.path_scopes.filter((item) => item.id !== id) })
  }

  const addContainerRule = () => {
    const pattern = newContainerPattern.trim()
    if (!pattern) return
    const rule: ContainerScopeRule = {
      id: `ctr-${Date.now()}`,
      server_id: "*",
      match: newContainerMatch,
      pattern,
      actions: ["restart"],
    }
    setPolicy({ ...value, container_scopes: [...value.container_scopes, rule] })
    setNewContainerPattern("")
  }

  const toggleContainerAction = (ruleId: string, action: ContainerAction) => {
    setPolicy({
      ...value,
      container_scopes: value.container_scopes.map((rule) => {
        if (rule.id !== ruleId) return rule
        const next = rule.actions.includes(action)
          ? rule.actions.filter((a) => a !== action)
          : [...rule.actions, action]
        return { ...rule, actions: next }
      }),
    })
  }

  const removeContainerRule = (id: string) => {
    setPolicy({ ...value, container_scopes: value.container_scopes.filter((item) => item.id !== id) })
  }

  const activeCount =
    (value.environment_policy_enabled ? 1 : 0) +
    value.path_scopes.length +
    value.container_scopes.length +
    Object.values(value.context_scopes).filter(Boolean).length

  return (
    <Collapsible className="border-t pt-4" open={open} onOpenChange={next => {
      if (!next) {
        setPolicy(defaultTokenFineGrainedPolicy())
        setNewPath("")
        setNewContainerPattern("")
        setNewPathMode("allow")
        setNewContainerMatch("project")
      }
      onOpenChange(next)
    }}>
      <CollapsibleTrigger disabled={disabled && !open} className="group flex w-full items-center justify-between gap-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
        <span className="flex items-center gap-1.5">
          <ChevronRight className="size-3.5 transition-transform group-data-[state=open]:rotate-90" />
          {t("fineGrained.title")}
        </span>
        {activeCount > 0 ? (
          <Badge variant="secondary" className="h-5 text-[11px] font-normal tabular-nums">
            {t("fineGrained.activeCount", { count: activeCount })}
          </Badge>
        ) : null}
      </CollapsibleTrigger>

      <CollapsibleContent className="mt-4 space-y-5">
        {/* 1. Environment Upper-Bound Policy (#59 / D15) */}
        <div className="space-y-2.5 rounded-lg border border-divider bg-muted/20 p-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5">
              <Label className="text-xs font-medium">{t("fineGrained.envPolicyTitle")}</Label>
              <p className="text-[11px] leading-4 text-muted-foreground">{t("fineGrained.envPolicyDesc")}</p>
            </div>
            <Switch
              disabled={disabled}
              checked={value.environment_policy_enabled}
              onCheckedChange={(checked) => setPolicy({ ...value, environment_policy_enabled: checked })}
            />
          </div>

          {value.environment_policy_enabled ? (
            <div className="space-y-2.5 pt-2">
              {ENV_KEYS.map((env) => (
                <div key={env} className="space-y-1.5 rounded-md border border-divider bg-background p-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-foreground">{t(`fineGrained.envs.${env}`)}</span>
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {value.environment_policy[env].length}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ENV_CAP_ACTIONS.map((action) => {
                      const active = value.environment_policy[env].includes(action)
                      return (
                        <button
                          key={action}
                          type="button"
                          disabled={disabled}
                          onClick={() => toggleEnvAction(env, action)}
                          className={`rounded border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                            active
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-divider text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {action}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>

        {/* 2. File Path Scopes (#60) */}
        <div className="space-y-2.5 rounded-lg border border-divider bg-muted/20 p-3.5">
          <div className="space-y-0.5">
            <Label className="text-xs font-medium">{t("fineGrained.pathScopesTitle")}</Label>
            <p className="text-[11px] leading-4 text-muted-foreground">{t("fineGrained.pathScopesDesc")}</p>
          </div>
          {hasShell ? (
            <div className="flex items-start gap-2 rounded-md border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              <span>{t("fineGrained.pathShellBypassWarning")}</span>
            </div>
          ) : null}
          {value.path_scopes.length > 0 ? (
            <div className="divide-y divide-divider rounded-md border border-divider bg-background">
              {value.path_scopes.map((rule) => (
                <div key={rule.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <Badge variant={rule.mode === "deny" ? "error" : "secondary"} className="h-5 text-[10px] font-normal">
                      {t(`fineGrained.pathMode.${rule.mode}`)}
                    </Badge>
                    <code className="truncate font-mono text-foreground">{rule.path}</code>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={disabled}
                    aria-label={t("fineGrained.removeRule")}
                    onClick={() => removePathRule(rule.id)}
                  >
                    <Trash2 className="size-3.5 text-muted-foreground" />
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Select value={newPathMode} disabled={disabled} onValueChange={(v) => setNewPathMode(v as PathScopeMode)}>
              <SelectTrigger className="h-8 w-24 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="allow">{t("fineGrained.pathMode.allow")}</SelectItem>
                <SelectItem value="deny">{t("fineGrained.pathMode.deny")}</SelectItem>
              </SelectContent>
            </Select>
            <Input
              value={newPath}
              disabled={disabled}
              placeholder="/etc/nginx/conf.d"
              className="h-8 min-w-44 flex-1 bg-background font-mono text-xs"
              onChange={(event) => setNewPath(event.target.value)}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              disabled={disabled || !newPath.trim().startsWith("/")}
              onClick={addPathRule}
            >
              <Plus className="size-3.5" />
              {t("fineGrained.addRule")}
            </Button>
          </div>
        </div>

        {/* 3. Container Scopes (#61) */}
        {hasDockerManage ? (
          <div className="space-y-2.5 rounded-lg border border-divider bg-muted/20 p-3.5">
            <div className="space-y-0.5">
              <Label className="text-xs font-medium">{t("fineGrained.containerScopesTitle")}</Label>
              <p className="text-[11px] leading-4 text-muted-foreground">{t("fineGrained.containerScopesDesc")}</p>
            </div>
            {value.container_scopes.map((rule) => (
              <div key={rule.id} className="space-y-2 rounded-md border border-divider bg-background p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="h-5 text-[10px] font-normal">
                      {t(`fineGrained.containerMatch.${rule.match}`)}
                    </Badge>
                    <code className="font-mono text-foreground">{rule.pattern}*</code>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={disabled}
                    aria-label={t("fineGrained.removeRule")}
                    onClick={() => removeContainerRule(rule.id)}
                  >
                    <Trash2 className="size-3.5 text-muted-foreground" />
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {CONTAINER_SAFE_ACTIONS.map((action) => {
                    const active = rule.actions.includes(action)
                    return (
                      <button
                        key={action}
                        type="button"
                        disabled={disabled}
                        onClick={() => toggleContainerAction(rule.id, action)}
                        className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                          active
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-divider text-muted-foreground"
                        }`}
                      >
                        {action}
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => toggleContainerAction(rule.id, "remove")}
                    className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                      rule.actions.includes("remove")
                        ? "border-destructive bg-destructive/10 text-destructive"
                        : "border-divider text-muted-foreground"
                    }`}
                  >
                    remove ({t("fineGrained.separateGrant")})
                  </button>
                </div>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Select
                value={newContainerMatch}
                disabled={disabled}
                onValueChange={(v) => setNewContainerMatch(v as ContainerMatchKind)}
              >
                <SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="project">{t("fineGrained.containerMatch.project")}</SelectItem>
                  <SelectItem value="name">{t("fineGrained.containerMatch.name")}</SelectItem>
                </SelectContent>
              </Select>
              <Input
                value={newContainerPattern}
                disabled={disabled}
                placeholder="easyssh-"
                className="h-8 min-w-40 flex-1 bg-background font-mono text-xs"
                onChange={(event) => setNewContainerPattern(event.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                disabled={disabled || !newContainerPattern.trim()}
                onClick={addContainerRule}
              >
                <Plus className="size-3.5" />
                {t("fineGrained.addRule")}
              </Button>
            </div>
          </div>
        ) : null}

        {/* 4. Ops Context Sharing & Single-way Notification (#30 #53) */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2 rounded-lg border border-divider bg-muted/20 p-3">
            <span className="block text-xs font-medium text-foreground">{t("fineGrained.contextScopesTitle")}</span>
            {(["server", "group", "global"] as const).map((level) => (
              <label key={level} className="flex items-center gap-2 text-xs text-muted-foreground">
                <Checkbox
                  disabled={disabled}
                  checked={value.context_scopes[level]}
                  onCheckedChange={(checked) =>
                    setPolicy({
                      ...value,
                      context_scopes: { ...value.context_scopes, [level]: checked === true },
                    })
                  }
                />
                <span>{t(`fineGrained.contextLevel.${level}`)}</span>
              </label>
            ))}
          </div>

          <div className="flex items-start justify-between gap-3 rounded-lg border border-divider bg-muted/20 p-3">
            <div className="space-y-0.5">
              <Label className="text-xs font-medium">{t("fineGrained.prodNotifyTitle")}</Label>
              <p className="text-[11px] leading-4 text-muted-foreground">{t("fineGrained.prodNotifyDesc")}</p>
            </div>
            <Switch
              disabled={disabled}
              checked={value.notify_on_prod_change}
              onCheckedChange={(checked) => setPolicy({ ...value, notify_on_prod_change: checked })}
            />
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
