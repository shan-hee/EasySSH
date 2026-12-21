import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"

/** Move the same host, not the React tree: preserve Monaco undo, selection and active transfers. */
export function FullscreenSurface({ fullscreen, children }: { fullscreen: boolean; children: ReactNode }) {
  const slot = useRef<HTMLDivElement>(null)
  const [host] = useState(() => {
    if (typeof document === "undefined") return null
    const element = document.createElement("div")
    element.className = "contents"
    return element
  })
  useLayoutEffect(() => {
    if (!host || !slot.current) return
    const focused = document.activeElement
    const restore = focused instanceof HTMLElement && host.contains(focused)
    const destination = fullscreen ? document.body : slot.current
    destination.appendChild(host)
    if (restore) focused.focus({ preventScroll: true })
  }, [fullscreen, host])
  useLayoutEffect(() => () => { host?.remove() }, [host])
  return <>
    <div ref={slot} className="contents" />
    {host && createPortal(children, host)}
  </>
}
