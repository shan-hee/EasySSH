import { useState } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { CheckCircle2, KeyRound, ShieldCheck, TriangleAlert, XCircle } from "lucide-react"
import { PageHeader } from "@/components/page-header"
import { DashboardPageContent } from "@/components/dashboard-page-content"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ServerScopePicker } from "@/components/servers/server-scope-picker"
import { serversApi } from "@/lib/api/servers"
import { loadAllServers } from "@/lib/server-utils"
import { tokenResourceLimit } from "@/lib/token-authorization"
import { useAIMCPPreviewStore } from "@/lib/ai-mcp-preview"
import { cn } from "@/lib/utils"

const OAUTH_EXPIRY_OPTIONS = [
  { key: "30m", minutes: 30 },
  { key: "2h", minutes: 120 },
  { key: "7d", minutes: 7 * 24 * 60 },
  { key: "30d", minutes: 30 * 24 * 60 },
] as const

export default function MCPOAuthAuthorizePage() {
  const { t } = useTranslation("automation")
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const oauthEnabled = useAIMCPPreviewStore().access.oauth_enabled

  const clientName = searchParams.get("client_name") || "External MCP Client"
  const redirectUri = searchParams.get("redirect_uri") || "http://127.0.0.1:41932/oauth/callback"
  const rawScopes = (searchParams.get("scope") || "monitor.read files.read scripts.execute")
    .split(/[\s,]+/)
    .filter(Boolean)

  const serversQuery = useQuery({
    queryKey: ["mcp-oauth-servers"],
    enabled: oauthEnabled,
    queryFn: () => loadAllServers((params) => serversApi.list(params)),
  })

  const [selectedServers, setSelectedServers] = useState<string[]>([])
  const [expiryKey, setExpiryKey] = useState<(typeof OAUTH_EXPIRY_OPTIONS)[number]["key"]>("7d")
  const [result, setResult] = useState<"idle" | "approved" | "denied">("idle")

  const hasShell = rawScopes.includes("terminal.connect")
  const canAuthorize = serversQuery.isSuccess && selectedServers.length > 0 &&
    selectedServers.every(id => serversQuery.data.some(server => server.id === id))

  if (!oauthEnabled) {
    return (
      <>
        <PageHeader title={t("oauth.title")} />
        <DashboardPageContent className="workspace-reading">
          <div className="rounded-lg border border-divider bg-card p-6 text-sm text-muted-foreground">
            {t("oauth.disabledNotice")}
          </div>
          <Button variant="outline" className="mt-4" onClick={() => navigate("/dashboard/mcp")}>
            {t("oauth.backToMcp")}
          </Button>
        </DashboardPageContent>
      </>
    )
  }

  return (
    <>
      <PageHeader title={t("oauth.title")} />
      <DashboardPageContent className="workspace-reading space-y-5">
        {result === "approved" ? (
          <section className="space-y-4 rounded-xl border border-emerald-500/30 bg-card p-6">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-foreground">{t("oauth.approvedTitle", { client: clientName })}</h2>
                <p className="text-xs leading-5 text-muted-foreground">
                  {t("oauth.approvedDesc", { count: selectedServers.length })}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => navigate("/dashboard/mcp")}>
                {t("oauth.backToMcp")}
              </Button>
            </div>
          </section>
        ) : result === "denied" ? (
          <section className="space-y-4 rounded-xl border border-divider bg-card p-6">
            <div className="flex items-start gap-3">
              <XCircle className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-foreground">{t("oauth.deniedTitle")}</h2>
                <p className="text-xs text-muted-foreground">{t("oauth.deniedDesc", { client: clientName })}</p>
              </div>
            </div>
            <div className="flex justify-end">
              <Button variant="outline" size="sm" onClick={() => navigate("/dashboard/mcp")}>
                {t("oauth.backToMcp")}
              </Button>
            </div>
          </section>
        ) : (
          <section className="space-y-5 rounded-xl border border-divider bg-card p-6">
            <div className="flex items-start gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <KeyRound className="size-4" />
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <h2 className="text-base font-semibold text-foreground">
                  {t("oauth.requestHeading", { client: clientName })}
                </h2>
                <p className="truncate font-mono text-xs text-muted-foreground" title={redirectUri}>
                  {redirectUri}
                </p>
              </div>
            </div>

            <div className="space-y-2 border-t border-divider pt-4">
              <span className="text-xs font-medium text-foreground">{t("oauth.requestedScopes")}</span>
              <div className="flex flex-wrap gap-1.5">
                {rawScopes.map((scope) => (
                  <Badge key={scope} variant={scope === "terminal.connect" ? "warning" : "secondary"} className="font-mono text-xs font-normal">
                    {scope}
                  </Badge>
                ))}
              </div>
              {hasShell ? (
                <div className="flex items-start gap-2 rounded-md border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                  <span>{t("commandWarning")}</span>
                </div>
              ) : null}
            </div>

            <div className="space-y-2">
              <span className="text-xs font-medium text-foreground">{t("oauth.selectServers")}</span>
              {serversQuery.isError && <p role="alert" className="text-sm text-negative">{t("oauth.loadFailed")}</p>}
              <ServerScopePicker
                servers={serversQuery.data ?? []}
                value={selectedServers}
                loading={serversQuery.isPending}
                disabled={!serversQuery.isSuccess}
                limit={tokenResourceLimit}
                onChange={setSelectedServers}
              />
            </div>

            <div className="space-y-2">
              <span className="text-xs font-medium text-foreground">{t("expiry")}</span>
              <div className="flex flex-wrap gap-1.5">
                {OAUTH_EXPIRY_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    aria-pressed={expiryKey === opt.key}
                    onClick={() => setExpiryKey(opt.key)}
                    className={cn(
                      "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                      expiryKey === opt.key
                        ? "border-primary bg-primary text-primary-foreground"
                        : "bg-background text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t(`oauth.expiry.${opt.key}`)}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-divider pt-4">
              <Button type="button" variant="outline" size="sm" onClick={() => setResult("denied")}>
                {t("oauth.deny")}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!canAuthorize}
                onClick={() => setResult("approved")}
              >
                <ShieldCheck className="size-3.5" />
                {t("oauth.authorize")}
              </Button>
            </div>
          </section>
        )}
      </DashboardPageContent>
    </>
  )
}
