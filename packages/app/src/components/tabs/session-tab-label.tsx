import { Clock3, FolderOpen, PanelsTopLeft, Monitor, Pin, Terminal, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { TERMINAL_WORKSPACE_TAB_ID, type TerminalSession } from "@/components/terminal/types"
import { formatHostPort } from "@/lib/server-utils"

/** A tab represents a session, not host availability. The config tab has no connection. */
export function SessionTabLabel({ session }: { session: TerminalSession }) {
  const { t } = useTranslation("terminal")
  const { type, serverName, host, username, port, connectionPhase, status, pinned } = session
  const split = session.id === TERMINAL_WORKSPACE_TAB_ID
  const protocol = split || type === "config" ? "" : type === "vnc" ? "noVNC" : type === "rdp" ? "RDP" : type === "sftp" ? "SFTP" : "SSH"
  const Icon = type === "sftp" ? FolderOpen : type === "vnc" || type === "rdp" ? Monitor : Terminal
  const target = host && `${username ? `${username}@` : ""}${port ? formatHostPort(host, port) : host}`
  const waiting = {
    ticket: t("connectionLoaderPreparing"),
    ws_connecting: t("connectionLoaderTransport"),
    ssh_connecting: t("connectionLoaderSsh"),
    authenticating: t("connectionLoaderAuthenticating"),
    reconnecting: t("connectionLoaderReconnecting"),
    idle: session.shouldConnect && status !== "connected" ? t("sessionConnecting") : "",
    ready: "", closed: "", failed: "",
  }[connectionPhase] || (status === "reconnecting" ? t("connectionLoaderReconnecting") : "")
  const failed = connectionPhase === "failed"
  const connected = status === "connected"
  const state = !protocol ? "" : failed ? t("connectionLoaderFailed") : waiting || (connected ? t("sessionConnected") : t("sessionDisconnected"))
  const name = serverName.trim() || target || protocol
  const identity = target && [target.toLowerCase(), host?.toLowerCase()].includes(name.toLowerCase()) ? target : name
  const detail = [protocol !== identity && protocol, state, pinned && t("tabPinned"), target !== identity && target, type === "sftp" && (session.currentPath ?? "/")].filter(Boolean).join(" · ")

  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 leading-4" title={[identity, detail].filter(Boolean).join(" · ")}>
      {split && <PanelsTopLeft aria-hidden className="size-3.5 shrink-0" />}
      {protocol && <>
        <span aria-hidden="true" className="grid size-3 shrink-0 place-items-center">
          {failed ? <X className="size-3 text-negative" /> :
            waiting ? <Clock3 className="size-3 text-caution motion-safe:animate-pulse" /> :
            connected ? <span className="size-1.5 rounded-full bg-positive" /> :
            <span className="size-1.5 rounded-full border border-muted-foreground" />}
        </span>
        <Icon aria-hidden className="size-3.5 shrink-0" />
      </>}
      <span className="min-w-0 max-w-36 truncate">{identity}</span>
      {pinned && <Pin aria-hidden className="size-3 shrink-0" />}
      {detail && <span className="sr-only"> · {detail}</span>}
    </span>
  )
}
