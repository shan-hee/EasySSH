import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import createGlobe, { type COBEOptions, type Marker } from "cobe"
import { useTranslation } from "react-i18next"

import { useEffectiveThemeMode } from "@/hooks/use-effective-theme-mode"
import { hexToRgb } from "@/lib/color-utils"
import { getCountryCoord } from "@/lib/country-coords"
import { formatRegionName } from "@/lib/region-display"
import type { OverviewRegionCount } from "@/lib/api/dashboard"

interface InteractiveLocation {
  id: string
  countryCode: string
  name: string
  location: [number, number]
  count: number
  size: number
}

type GlobeAppearance = Pick<
  COBEOptions,
  | "baseColor"
  | "dark"
  | "diffuse"
  | "glowColor"
  | "mapBaseBrightness"
  | "mapBrightness"
  | "markerColor"
  | "opacity"
>

const DEG = Math.PI / 180
const clampTilt = (tilt: number) => Math.min(1.25, Math.max(-1.25, tilt))

function readThemeColor(token: string, fallback: [number, number, number]) {
  if (typeof document === "undefined") return fallback

  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(`--${token}`)
    .trim()
  const rgb = hexToRgb(value)
  return rgb
    ? rgb.map((channel) => channel / 255) as [number, number, number]
    : fallback
}

function mixColor(
  from: [number, number, number],
  to: [number, number, number],
  amount: number,
): [number, number, number] {
  return from.map((channel, index) => (
    channel + (to[index] - channel) * amount
  )) as [number, number, number]
}

function getInteractiveAppearance(isDark: boolean, themeRevision = 0): GlobeAppearance {
  // CSS token changes are external to React values; the revision intentionally invalidates memoized reads.
  void themeRevision
  const background = readThemeColor(
    "background",
    isDark ? [0.08, 0.08, 0.08] : [0.98, 0.98, 0.98],
  )
  const foreground = readThemeColor(
    "foreground",
    isDark ? [0.98, 0.98, 0.98] : [0.12, 0.12, 0.12],
  )
  const primary = readThemeColor(
    "primary",
    isDark ? [0.92, 0.92, 0.92] : [0.12, 0.18, 0.38],
  )

  return {
    dark: isDark ? 1 : 0,
    diffuse: isDark ? 1.85 : 1.5,
    mapBrightness: isDark ? 11.5 : 10,
    mapBaseBrightness: isDark ? 0.14 : 0.025,
    baseColor: isDark
      ? mixColor(background, foreground, 0.34)
      : mixColor(background, foreground, 0.025),
    markerColor: primary,
    glowColor: isDark ? mixColor(background, foreground, 0.22) : background,
    opacity: isDark ? 0.94 : 0.78,
  }
}

// Orthographic projection for a square COBE viewport with zero offset and scale 1.
// Labels use the same rotation as the dots; they never chase a second animation.
function project(point: InteractiveLocation, phi: number, theta: number, width: number) {
  const [lat, lng] = point.location
  const y = Math.sin(lat * DEG)
  const radius = Math.cos(lat * DEG)
  const a = lng * DEG + phi
  const depth = y * Math.sin(theta) - radius * Math.sin(a) * Math.cos(theta)
  if (depth < 0.075) return null
  return {
    x: width * (0.5 + 0.4 * radius * Math.cos(a)),
    y: width * (0.5 - 0.4 * (y * Math.cos(theta) + radius * Math.sin(a) * Math.sin(theta))),
  }
}

export function DashboardGlobe({
  distribution, selectedCountryCode, onSelectCountry,
}: {
  distribution: OverviewRegionCount[]
  selectedCountryCode: string | null
  onSelectCountry: (country: string | null) => void
}) {
  const { t, i18n } = useTranslation("dashboard")
  const { mode, version } = useEffectiveThemeMode()
  const canvasHost = useRef<HTMLDivElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const labels = useRef(new Map<string, HTMLButtonElement>())
  const render = useRef<() => void>(() => {})
  const angle = useRef({ phi: 3.05, theta: 0.32 })
  const initializedFromLocations = useRef(false)
  const drag = useRef<{ id: number; x: number; y: number; phi: number; theta: number } | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const appearance = useMemo(() => getInteractiveAppearance(mode === "dark", version), [mode, version])
  const locations = useMemo<InteractiveLocation[]>(() => {
    const max = Math.max(1, ...distribution.map(item => item.count))
    return distribution.flatMap<InteractiveLocation>(item => {
      const coordinate = getCountryCoord(item.country_code)
      if (!coordinate) return []
      const [lng, lat] = coordinate
      return [{
        id: item.country_code.toLowerCase(),
        countryCode: item.country_code,
        name: formatRegionName(item.country_code, item.region, i18n.language),
        location: [lat, lng],
        count: item.count,
        size: 0.024 + Math.sqrt(item.count / max) * 0.03,
      }]
    })
  }, [distribution, i18n.language])
  const markers = useMemo<Marker[]>(() => locations.map(({ location, size }) => ({ location, size })), [locations])
  const focused = hover ?? selectedCountryCode
  const label = locations.find(item => item.countryCode === focused)
  const drawing = useRef({ appearance, locations, markers, focused, selectedCountryCode })
  useLayoutEffect(() => {
    if (!initializedFromLocations.current && locations.length > 0 && !selectedCountryCode) {
      initializedFromLocations.current = true
      const [lat, lng] = locations[0].location
      angle.current = { phi: -Math.PI / 2 - lng * DEG, theta: clampTilt(lat * DEG) }
    }
    if (selectedCountryCode && drawing.current.selectedCountryCode !== selectedCountryCode) {
      const selected = locations.find(place => place.countryCode === selectedCountryCode)
      if (selected) {
        const [lat, lng] = selected.location
        angle.current = { phi: -Math.PI / 2 - lng * DEG, theta: clampTilt(lat * DEG) }
      }
    }
    drawing.current = { appearance, locations, markers, focused, selectedCountryCode }
    render.current()
  }, [appearance, locations, markers, focused, selectedCountryCode])

  useEffect(() => {
    const mount = canvasHost.current
    const root = host.current
    if (!mount || !root) return
    // Create a fresh canvas element per mount so React StrictMode remounts never reuse a destroyed WebGL2 context.
    const el = document.createElement("canvas")
    el.className = "size-full cursor-grab touch-none select-none active:cursor-grabbing"
    el.setAttribute("aria-hidden", "true")
    mount.replaceChildren(el)

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !event.isPrimary) return
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, ...angle.current }
      el.setPointerCapture(event.pointerId)
      render.current()
    }
    const onPointerMove = (event: PointerEvent) => {
      const start = drag.current
      if (!start || start.id !== event.pointerId) return
      angle.current.phi = start.phi + (event.clientX - start.x) / 120
      angle.current.theta = clampTilt(start.theta + (event.clientY - start.y) / 220)
      render.current()
    }
    const onPointerRelease = () => {
      drag.current = null
      render.current()
    }
    el.addEventListener("pointerdown", onPointerDown)
    el.addEventListener("pointermove", onPointerMove)
    el.addEventListener("pointerup", onPointerRelease)
    el.addEventListener("pointercancel", onPointerRelease)
    el.addEventListener("lostpointercapture", onPointerRelease)

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)")
    let width = Math.max(1, root.clientWidth)
    let visible = false
    let frame = 0
    let lastFrame = 0
    let dirty = true
    let previous = drawing.current
    let previousWidth = width
    let globe: ReturnType<typeof createGlobe>
    try {
      globe = createGlobe(el, {
        devicePixelRatio: Math.min(window.devicePixelRatio || 1, 1.75),
        width, height: width, ...angle.current, mapSamples: 16_000,
        scale: 1, offset: [0, 0], markerElevation: 0, markers: previous.markers, ...previous.appearance,
      })
    } catch {
      setUnavailable(true)
      return
    }

    // Match the fixed-size chips in overview-page.css. Clamp label boxes,
    // not marker coordinates, so a point near the limb remains readable.
    const labelWidth = 48
    const labelHeight = 22
    const labelGap = 4
    const positionLabels = () => {
      const { locations, focused } = drawing.current
      const ordered = focused ? [...locations.filter(item => item.countryCode === focused), ...locations.filter(item => item.countryCode !== focused)] : locations
      const occupied: Array<{ x: number; y: number }> = []
      for (const location of ordered) {
        const node = labels.current.get(location.id)
        if (!node) continue
        const point = project(location, angle.current.phi, angle.current.theta, width)
        if (!point) {
          node.hidden = true
          continue
        }
        const left = Math.max(labelGap, Math.min(width - labelWidth - labelGap, Math.round(point.x - labelWidth / 2)))
        const top = Math.max(labelGap, Math.min(width - labelHeight - labelGap, Math.round(point.y - labelHeight - labelGap)))
        // Always give the focused region first choice, then prefer larger groups.
        if (occupied.some(slot => Math.abs(slot.x - left) < labelWidth + labelGap && Math.abs(slot.y - top) < labelHeight + labelGap)) {
          node.hidden = true
          continue
        }
        node.hidden = false
        occupied.push({ x: left, y: top })
        node.style.transform = `translate3d(${left}px,${top}px,0)`
      }
    }
    const draw = (now: number) => {
      frame = 0
      if (!visible || document.hidden) return
      const current = drawing.current
      const rotate = !motion.matches && !current.focused && !drag.current
      if (dirty || (rotate && now - lastFrame >= 40)) {
        if (rotate && !dirty) angle.current.phi += Math.min(80, now - lastFrame) * 0.00007
        globe.update({
          ...angle.current,
          ...(width !== previousWidth ? { width, height: width } : {}),
          ...(previous.appearance !== current.appearance ? current.appearance : {}),
          ...(previous.markers !== current.markers ? { markers: current.markers } : {}),
        })
        previousWidth = width
        previous = current
        lastFrame = now
        dirty = false
        positionLabels()
      }
      if (rotate) frame = requestAnimationFrame(draw)
    }
    const invalidate = () => {
      dirty = true
      if (!visible || document.hidden) {
        cancelAnimationFrame(frame)
        frame = 0
      } else if (!frame) frame = requestAnimationFrame(draw)
    }
    render.current = invalidate
    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting)
      invalidate()
    })
    const resize = new ResizeObserver(([entry]) => {
      width = Math.max(1, Math.round(entry.contentRect.width))
      invalidate()
    })
    observer.observe(root)
    resize.observe(root)
    document.addEventListener("visibilitychange", invalidate)
    motion.addEventListener("change", invalidate)
    // The map texture can arrive after the first static frame on reduced motion.
    const initialPaint = window.setTimeout(invalidate, 300)
    return () => {
      render.current = () => {}
      window.clearTimeout(initialPaint)
      cancelAnimationFrame(frame)
      document.removeEventListener("visibilitychange", invalidate)
      motion.removeEventListener("change", invalidate)
      observer.disconnect()
      resize.disconnect()
      el.removeEventListener("pointerdown", onPointerDown)
      el.removeEventListener("pointermove", onPointerMove)
      el.removeEventListener("pointerup", onPointerRelease)
      el.removeEventListener("pointercancel", onPointerRelease)
      el.removeEventListener("lostpointercapture", onPointerRelease)
      globe.destroy()
      mount.replaceChildren()
    }
  }, [])

  if (unavailable) return <p className="p-4 text-center text-sm text-muted-foreground">{t("globeFallback")}</p>
  return (
    <div className="console-globe" ref={host} role="group" aria-label={t("orbitGlobeLabel")}>
      <div ref={canvasHost} className="size-full" />
      {locations.map(item => (
        <button
          key={item.id}
          ref={node => {
            if (node) labels.current.set(item.id, node)
            else labels.current.delete(item.id)
          }}
          type="button"
          className="console-marker"
          hidden
          aria-pressed={selectedCountryCode === item.countryCode}
          aria-controls="dashboard-region-servers"
          aria-label={t("orbitInteractiveLocationLabel", { region: item.name, count: item.count })}
          onFocus={() => setHover(item.countryCode)}
          onBlur={() => setHover(null)}
          onPointerEnter={() => setHover(item.countryCode)}
          onPointerLeave={() => setHover(null)}
          onClick={() => onSelectCountry(selectedCountryCode === item.countryCode ? null : item.countryCode)}
        >
          {item.countryCode} <span>{item.count > 99 ? "99+" : item.count}</span>
        </button>
      ))}
      {label && <div className="console-globe-label">{label.name} · {t("mapServerCount", { count: label.count })}</div>}
    </div>
  )
}
