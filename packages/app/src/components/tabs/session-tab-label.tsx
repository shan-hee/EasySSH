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
  const detail = [protocol, state, pinned && t("tabPinned"), target, type === "sftp" && (session.currentPath ?? "/")].filter(Boolean).join(" · ")

  return (
    <span className="inline-flex min-w-0 items-center gap-1.5" title={[serverName, detail].filter(Boolean).join(" · ")}>
      {split && <PanelsTopLeft aria-hidden className="size-3.5 shrink-0" />}
      {protocol && <>
        {failed ? <X aria-hidden className="size-3 shrink-0 text-negative" /> :
          waiting ? <Clock3 aria-hidden className="size-3 shrink-0 text-caution" /> :
          connected ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-positive" /> :
          <span aria-hidden className="size-1.5 shrink-0 rounded-full border border-muted-foreground" />}
        <Icon aria-hidden className="size-3.5 shrink-0" />
      </>}
      <span className="max-w-36 truncate">{serverName}</span>
      {pinned && <Pin aria-hidden className="size-3 shrink-0" />}
      {detail && <span className="sr-only"> · {detail}</span>}
    </span>
  )
}
