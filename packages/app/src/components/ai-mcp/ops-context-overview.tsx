import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { BookOpen, ListChecks, ServerCog } from "lucide-react"
import { Streamdown } from "streamdown"
import { Disclosure } from "@/components/ui/disclosure"
import { LogTimestamp } from "@/components/logs/log-table-parts"
import { useAIMCPPreviewStore, type OpsContextScopeType } from "@/lib/ai-mcp-preview"
import type { Server } from "@/lib/server-types"

export interface ProfileTarget {
  id: string
  type: OpsContextScopeType
  label: string
  server?: Server
  demo?: boolean
}

function Notes({ content }: { content: string }) {
  return (
    <Streamdown mode="static" rehypePlugins={[]} components={{
      img: ({ alt }) => <span>{alt}</span>,
      a: ({ children }) => <span>{children}</span>,
    }} className="space-y-1.5 text-sm leading-6 [overflow-wrap:anywhere] [&_:is(h1,h2,h3,h4)]:mt-4 [&_:is(h1,h2,h3,h4)]:text-sm [&_:is(h1,h2,h3,h4)]:font-medium">
      {content}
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

export function OpsContextOverview({ target, servers, content, capacity, automatic }: {
  target: ProfileTarget
  servers: Server[]
  content: string
  capacity: string
  automatic: boolean
}) {
  const { t } = useTranslation("automation", { keyPrefix: "opsContext" })
  const { ops_contexts } = useAIMCPPreviewStore()
  const { type, id, server, demo } = target
  const members = servers.filter(item => item.group_id === id)
  const groupId = demo ? "demo-group-production" : server?.group_id
  const globalId = demo ? "demo-global" : "global"
  const inherited = ops_contexts.filter(doc => doc.content_markdown.trim() && (
    (type !== "global" && doc.scope_type === "global" && doc.scope_id === globalId)
    || (type === "server" && doc.scope_type === "group" && doc.scope_id === groupId)
  ))
  const groupRows: [string, ReactNode][] = [
    [t("members"), demo ? "prod-web-01, prod-web-02" : members.map(item => item.name || item.host).join(", ") || t("emptyGroup")],
    [t("systems"), demo ? "Ubuntu 24.04" : [...new Set(members.map(item => item.os).filter(Boolean))].join(", ")],
  ]
  const serverRows: [string, ReactNode][] = [
    [t("endpoint"), demo ? "192.0.2.18:22" : server && server.host + ":" + server.port],
    [t("system"), demo ? "Ubuntu 24.04 LTS · x86_64" : server?.os || t("unknown")],
    [t("group"), demo ? t("sampleGroup") : server?.group],
    [t("lastConnected"), demo ? t("sampleTime") : server?.last_connected ? <LogTimestamp value={server.last_connected} inline /> : t("never")],
  ]
  return (
    <div className="@container divide-y divide-divider text-sm">
      {type !== "global" && (
        <section className="space-y-4 pb-5">
          <h3 className="flex items-center gap-2 font-medium"><ServerCog className="size-4 text-muted-foreground" />
            {t(type === "group" ? "groupSummary" : "basics")}
          </h3>
          {type === "server" && (demo || server?.description) && (
            <p className="whitespace-pre-wrap leading-6 [overflow-wrap:anywhere]">{demo ? t("samplePurpose") : server?.description}</p>
          )}
          <Facts rows={type === "group" ? groupRows : serverRows} />
          {type === "group" && <p className="text-xs leading-5 text-muted-foreground">{t("groupHint")}</p>}
        </section>
      )}
      {type === "server" && (
        <section className="space-y-4 py-5">
          <h3 className="flex items-center gap-2 font-medium">
            <ListChecks className="size-4 text-muted-foreground" />{t("discovered")}
            <span className="ml-auto text-xs font-normal text-muted-foreground">{t(demo ? "verified" : "notCollected")}</span>
          </h3>
          {demo ? <Facts rows={[
            [t("services"), "Nginx · easyssh-api · Redis"],
            [t("deployment"), "Docker Compose · /opt/easyssh"],
            [t("configuration"), "/etc/nginx/conf.d/easyssh.conf"],
            [t("dependencies"), "db-prod-01 · backup-01"],
          ]} /> : <p className="text-sm leading-6 text-muted-foreground">{t(automatic ? "waiting" : "pausedHint")}</p>}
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
          summary={doc.scope_type === "global" ? t("global") : t("groupNotes") + " · " + (demo ? t("sampleGroup") : doc.scope_label)}>
          <Notes content={doc.content_markdown} />
        </Disclosure>
      ))}
    </div>
  )
}
