import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { BookOpen, ServerCog } from "lucide-react"
import { Streamdown } from "streamdown"
import { Disclosure } from "@/components/ui/disclosure"
import { LogTimestamp } from "@/components/logs/log-table-parts"
import type { OpsContext } from "@/lib/api/ops-context"
import type { Server } from "@/lib/server-types"

export type OpsContextScopeType = "global" | "group" | "server"

export interface ProfileTarget {
  id: string
  type: OpsContextScopeType
  label: string
  server?: Server
}

function stripAutoFactsMarkers(content: string): string {
  return content
    .replace(/<!--\s*ops-context:auto-facts:(?:start|end)\s*-->\n?/g, "")
    .trim()
}

function Notes({ content }: { content: string }) {
  return (
    <Streamdown mode="static" rehypePlugins={[]} components={{
      img: ({ alt }) => <span>{alt}</span>,
      a: ({ children }) => <span>{children}</span>,
    }} className="space-y-1.5 text-sm leading-6 [overflow-wrap:anywhere] [&_:is(h1,h2,h3,h4)]:mt-4 [&_:is(h1,h2,h3,h4)]:text-sm [&_:is(h1,h2,h3,h4)]:font-medium">
      {stripAutoFactsMarkers(content)}
    </Streamdown>
  )
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-4 @lg:grid-cols-2">
      {rows.map(([name, value]) => (
        <div key={name} className="min-w-0 space-y-1">
          <dt className="text-xs text-muted-foreground">{name}</dt>
          <dd className="text-sm [overflow-wrap:anywhere]">{value || "—"}</dd>
        </div>
      ))}
    </dl>
  )
}

export function OpsContextOverview({ target, servers, content, capacity, contexts }: {
  target: ProfileTarget
  servers: Server[]
  content: string
  capacity: string
  contexts: OpsContext[]
}) {
  const { t } = useTranslation("automation", { keyPrefix: "opsContext" })
  const { type, id, server } = target
  const members = servers.filter(item => item.group_id === id)
  const inherited = contexts.filter(doc => doc.content_markdown.trim() && (
    (type !== "global" && doc.scope_type === "global")
    || (type === "server" && doc.scope_type === "group" && doc.scope_id === server?.group_id)
  ))
  const groupRows: [string, ReactNode][] = [
    [t("members"), members.map(item => item.name || item.host).join(", ") || t("emptyGroup")],
    [t("systems"), [...new Set(members.map(item => item.os).filter(Boolean))].join(", ")],
  ]
  const serverRows: [string, ReactNode][] = [
    [t("endpoint"), server && server.host + ":" + server.port],
    [t("system"), server?.os || t("unknown")],
    [t("group"), server?.group],
    [t("lastConnected"), server?.last_connected ? <LogTimestamp value={server.last_connected} inline /> : t("never")],
  ]
  return (
    <div className="@container divide-y divide-divider text-sm">
      {type !== "global" && (
        <section className="space-y-4 pb-5">
          <h3 className="flex items-center gap-2 font-medium"><ServerCog className="size-4 text-muted-foreground" />
            {t(type === "group" ? "groupSummary" : "basics")}
          </h3>
          {type === "server" && server?.description && (
            <p className="whitespace-pre-wrap leading-6 [overflow-wrap:anywhere]">{server.description}</p>
          )}
          <Facts rows={type === "group" ? groupRows : serverRows} />
          {type === "group" && <p className="text-xs leading-5 text-muted-foreground">{t("groupHint")}</p>}
        </section>
      )}
      <section className={type === "global" ? "pb-5" : "py-5"}>
        <h3 className="mb-3 flex flex-wrap items-center gap-2 font-medium">
          <BookOpen className="size-4 text-muted-foreground" />{t(type === "global" ? "global" : type === "group" ? "groupNotes" : "notes")}
          <span className="ml-auto text-xs font-normal text-muted-foreground tabular-nums">{capacity}</span>
        </h3>
        {content.trim() ? <Notes content={content} /> : <p className="leading-6 text-muted-foreground">{t(type + "Empty")}</p>}
      </section>
      {inherited.map(doc => (
        <Disclosure key={doc.id} className="py-4" summaryClassName="text-sm" contentClassName="pl-5"
          summary={doc.scope_type === "global" ? t("global") : t("groupNotes")}>
          <Notes content={doc.content_markdown} />
        </Disclosure>
      ))}
    </div>
  )
}
