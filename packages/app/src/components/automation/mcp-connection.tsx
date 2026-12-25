import { useState } from "react"
import { useTranslation } from "react-i18next"
import { Check, Copy } from "lucide-react"
import { toast } from "sonner"
import { FormDialogHint } from "@/components/ui/form-dialog"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard"
import { getApiUrl } from "@/lib/api-client"
import { cn } from "@/lib/utils"

const json = (value: unknown) => JSON.stringify(value, null, 2)
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })

// Each entry renders the format the client reads directly, so users only
// replace the token placeholder instead of rewriting field names.
const clients = {
  codex: (url: string, token: string) => `[mcp_servers.easyssh]\nurl = ${JSON.stringify(url)}\nhttp_headers = { Authorization = ${JSON.stringify(`Bearer ${token}`)} }`,
  // The default local scope binds the server to the directory where the command ran.
  "claude-code": (url: string, token: string) => `claude mcp add --scope user --transport http easyssh ${url} --header "Authorization: Bearer ${token}"`,
  cursor: (url: string, token: string) => json({ mcpServers: { easyssh: { url, headers: bearer(token) } } }),
  vscode: (url: string, token: string) => json({ servers: { easyssh: { type: "http", url, headers: bearer(token) } } }),
  generic: (url: string, token: string) => json({ url, transport: "streamable-http", headers: bearer(token) }),
}
type Client = keyof typeof clients

export function CopyButton({ value, label, className }: { value: string; label: string; className?: string }) {
  const { t } = useTranslation("automation")
  const { isCopied, copyToClipboard } = useCopyToClipboard({ copiedDuration: 2000 })
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className={cn("shrink-0", className)}
      aria-label={label}
      title={label}
      onClick={() => { void copyToClipboard(value).catch(() => toast.error(t("copyFailed"))) }}
    >
      {isCopied ? <Check className="size-4 text-positive" /> : <Copy className="size-4" />}
    </Button>
  )
}

/** Never render a secret in either the value or the client snippet until explicitly revealed. */
export function MCPConnection({ token, revealed }: { token?: string; revealed?: boolean }) {
  const { t } = useTranslation("automation")
  const [client, setClient] = useState<Client>("codex")
  const endpoint = new URL(getApiUrl("/mcp"), window.location.href).href
  const snippet = clients[client](endpoint, token ?? "<ACCESS_TOKEN>")
  const visible = token && !revealed ? clients[client](endpoint, "••••••••••••••••") : snippet
  const ids: Client[] = ["codex", "claude-code", "cursor", "vscode", "generic"]
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Select value={client} onValueChange={value => {
            const next = ids.find(id => id === value)
            if (next) setClient(next)
          }}>
            <SelectTrigger aria-label={t("connectionTitle")} className="min-w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              {ids.map(id => <SelectItem key={id} value={id}>{t(`clients.${id}`)}</SelectItem>)}
            </SelectContent>
          </Select>
          <FormDialogHint ariaLabel={t("connectionTitle")}>
            {t(`clientHints.${client}`)}{token ? "" : ` ${t("replaceToken")}`}
          </FormDialogHint>
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {token && <span className="max-w-48 text-right leading-4 text-caution">{t("copyIncludesSecret")}</span>}
          <CopyButton key={client} value={snippet} label={t("copyConfig")} />
        </div>
      </div>
      <pre tabIndex={0} className="scrollbar-custom max-h-60 overflow-auto whitespace-pre-wrap rounded-md bg-surface-hover p-3 font-mono text-xs leading-5 [overflow-wrap:anywhere]">{visible}</pre>
    </div>
  )
}
