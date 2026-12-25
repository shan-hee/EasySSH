import { ListScroll } from "@/components/ui/scroll-area"
import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import {
  Eye,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Shield,
  Trash2,
} from "lucide-react"
import { toast } from "sonner"
import { SearchInput } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import { automationApi, type AccessToken } from "@/lib/api/automation"
import { getErrorMessage } from "@/lib/error-utils"
import { queryKeys } from "@/lib/query-keys"
import { InlineStatusBadge } from "@/components/ui/inline-status-badge"
import { LogTimestamp } from "@/components/logs/log-table-parts"

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000
function isExpiringSoon(token: AccessToken): boolean {
  if (!token.active || !token.expires_at) return false
  const diff = new Date(token.expires_at).getTime() - Date.now()
  return diff > 0 && diff <= SEVEN_DAYS_MS
}

export function TokenTable({
  tokens,
  onViewPermissions,
  onEdit,
  onShowToken,
}: {
  tokens: AccessToken[]
  onViewPermissions: (token: AccessToken) => void
  onEdit: (token: AccessToken) => void
  onShowToken: (token: AccessToken, value?: string) => void
}) {
  const { t } = useTranslation("automation")
  const { t: sharing } = useTranslation("sharing")
  const queryClient = useQueryClient()
  const { confirm, confirmDialog } = useConfirmDialog()
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState("all")
  const [pending, setPending] = useState<string | null>(null)
  const needle = query.trim().toLocaleLowerCase()
  const tokensByName = tokens.filter(token => [token.name, token.grant_name].some(value => value?.toLocaleLowerCase().includes(needle)))
  const active = tokensByName.filter(token => token.active)
  const expiring = active.filter(isExpiringSoon)
  const scheduled = tokensByName.filter(token => token.scheduled)
  const inactive = tokensByName.filter(token => !token.active && !token.scheduled)
  const rows = filter === "active" ? active : filter === "expiring" ? expiring : filter === "scheduled" ? scheduled : filter === "inactive" ? inactive : [...active, ...scheduled, ...inactive]

  const revoke = async (token: AccessToken) => {
    if (
      !(await confirm({
        title: t("revokeTitle", { name: token.name }),
        description: t("revokeDescription"),
        confirmText: t("revoke"),
        variant: "destructive",
      }))
    ) {
      return
    }
    setPending(token.id)
    try {
      await automationApi.revokeToken(token.id)
      await queryClient.invalidateQueries({ queryKey: queryKeys.automation.tokens })
    } catch (error) {
      toast.error(getErrorMessage(error, t("revokeFailed")))
    } finally { setPending(null) }
  }

  const rotate = async (token: AccessToken) => {
    if (
      !(await confirm({
        title: t("rotateTitle", { name: token.name }),
        description: t("rotateDescription"),
        confirmText: t("rotate"),
      }))
    ) {
      return
    }
    setPending(token.id)
    try {
      const { token: value } = await automationApi.rotateToken(token.id)
      await queryClient.invalidateQueries({ queryKey: queryKeys.automation.tokens })
      onShowToken(token, value)
    } catch (error) {
      toast.error(getErrorMessage(error, t("rotateFailed")))
    } finally { setPending(null) }
  }

  return (
    <div className="@container/tokens flex min-h-0 flex-1 flex-col gap-3">
      {confirmDialog}
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput className="h-9 flex-1 basis-52 sm:max-w-xs" value={query} onChange={event => setQuery(event.target.value)}
          aria-label={t("tokenSearch")} placeholder={t("tokenSearch")} />
        <Select value={filter} onValueChange={setFilter}>
          <SelectTrigger aria-label={t("columns.status")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("allTokens")} · {tokensByName.length}</SelectItem>
            <SelectItem value="active">{t("status.active")} · {active.length}</SelectItem>
            <SelectItem value="scheduled">{t("status.scheduled")} · {scheduled.length}</SelectItem>
            <SelectItem value="expiring">{t("expiringSoon")} · {expiring.length}</SelectItem>
            <SelectItem value="inactive">{t("inactiveTokensTitle", { count: inactive.length })}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {rows.length === 0 && (
        <div className="flex flex-wrap items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
          {t("noMatch")}
          <Button size="sm" variant="outline" onClick={() => { setFilter("all"); setQuery("") }}>{t("clearFilters")}</Button>
        </div>
      )}
      <ListScroll outside key={JSON.stringify([query, filter])} className="min-h-36 grow basis-0" contentClassName="divide-y divide-divider">
        {rows.map(token => {
          const soon = isExpiringSoon(token)
          const editable = (token.active || token.scheduled) && token.editable
          return (
            <article key={token.id} className="grid items-center gap-3 py-3 @4xl/tokens:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto]" aria-busy={pending === token.id}>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="max-w-full truncate text-sm font-medium" title={token.name}>{token.name}</h3>
                  <InlineStatusBadge status={!token.active ? "inactive" : soon ? "warning" : "success"}
                    label={token.active ? soon ? t("expiringSoon") : t("status.active") : token.scheduled ? t("status.scheduled") : token.revoked_at ? t("status.revoked") : t("status.inactive")} />
                </div>
                {token.grant_name && token.grant_name !== token.name && (
                  <p className="truncate text-xs text-muted-foreground" title={token.grant_name}>{token.grant_name}</p>
                )}
              </div>
              <dl className="grid min-w-0 grid-cols-2 gap-2 text-xs leading-5 tabular-nums">
                <div>
                  <dt className="text-muted-foreground">{t(token.scheduled ? "startsAt" : "columns.lastUsed")}</dt>
                  <dd>{token.scheduled && token.starts_at ? <LogTimestamp value={token.starts_at} inline />
                    : token.last_used_at ? <LogTimestamp value={token.last_used_at} inline /> : t("never")}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t("columns.expires")}</dt>
                  <dd className={soon ? "text-caution" : undefined}>{token.expires_at ? <LogTimestamp value={token.expires_at} inline /> : sharing("longLived")}</dd>
                </div>
              </dl>
              <div className="flex flex-wrap items-center gap-1 @4xl/tokens:justify-end">
                <Button variant="outline" size="sm" onClick={() => onViewPermissions(token)}
                  aria-label={t("viewPermissions") + " · " + token.name}>
                  <Shield />{t("viewPermissions")}
                </Button>
                {(token.active || token.scheduled) && (
                  <Button variant="ghost" size="sm" disabled={pending === token.id} onClick={() => onShowToken(token)}
                    aria-label={t("showToken") + " · " + token.name}>
                    <Eye />{t("showToken")}
                  </Button>
                )}
                {editable && <Button variant="ghost" size="icon-sm" disabled={pending === token.id} title={t("editPermissions")}
                  aria-label={t("editPermissions")} onClick={() => onEdit(token)}><Pencil /></Button>}
                {(token.active || !token.revoked_at) && (
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label={t("columns.actions")} disabled={pending !== null}>
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {token.active && <DropdownMenuItem onSelect={() => void rotate(token)}><RefreshCw />{t("rotate")}</DropdownMenuItem>}
                      {!token.revoked_at && <DropdownMenuItem variant="destructive" onSelect={() => void revoke(token)}><Trash2 />{t("revoke")}</DropdownMenuItem>}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            </article>
          )
        })}
      </ListScroll>
    </div>
  )
}
