import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import * as THREE from "three"
import { OrbitControls } from "three/addons/controls/OrbitControls.js"

import { getCountryCoord } from "@/lib/country-coords"
import { formatRegionName } from "@/lib/region-display"
import type { OverviewRegionCount } from "@/lib/api/dashboard"
import worldData from "./dashboard-world-data"

const COUNTRY_GROUPS: Record<string, { display_name: string; members: string[] }> = {
  CHN: { display_name: "China", members: ["China", "Taiwan"] },
}
const EARTH_RADIUS = 5.84
const POLAR_SAFE_TILT = THREE.MathUtils.degToRad(48)
const GLOBAL_CAMERA_POSITION = new THREE.Vector3(0, 6.8, 25.2)
const CLIENT_ORIGIN = {
  longitude: 121.4737,
  latitude: 31.2304,
  fallbackLon: 116.4074,
  fallbackLat: 39.9042,
}

const COUNTRY_FOCUS_OVERRIDES: Record<string, { center: [number, number]; focusDist: number }> = {
  US: { center: [-98.5, 39.8], focusDist: 14.5 },
  CN: { center: [108.5, 34.0], focusDist: 14.3 },
  DE: { center: [10.45, 51.16], focusDist: 10.8 },
  FR: { center: [2.21, 46.22], focusDist: 11.2 },
  JP: { center: [138.25, 36.2], focusDist: 10.8 },
  GB: { center: [-1.8, 53.2], focusDist: 10.6 },
  SG: { center: [103.82, 1.35], focusDist: 9.2 },
  HK: { center: [114.11, 22.4], focusDist: 9.2 },
  MO: { center: [113.54, 22.2], focusDist: 9.2 },
}

const STATUS_META = {
  connected: { colorLight: "#16a34a", colorDark: "#2dd48f", hexLight: 0x16a34a, hexDark: 0x2dd48f },
  online: { colorLight: "#0284c7", colorDark: "#38bdf8", hexLight: 0x0284c7, hexDark: 0x38bdf8 },
} as const

type ThemeMode = "light" | "dark"
type GlobeMode = "GLOBAL" | "COUNTRY" | "SERVER"
type WorldEntry = readonly [string, string, string, readonly (readonly number[])[]]
type GeoFeature = {
  type: "Feature"
  properties: { name: string; iso2: string; iso3: string }
  geometry: { type: "MultiPolygon"; coordinates: number[][][][] }
}
type GeoJson = { type: "FeatureCollection"; features: GeoFeature[] }

interface FeatureBbox {
  feature: GeoFeature
  minLon: number
  maxLon: number
  minLat: number
  maxLat: number
  name: string
  iso2: string
  groupId: string
}

interface CountryEntry {
  group: { id: string; alpha2: string; display_name: string }
  features: GeoFeature[]
  center: THREE.Vector3
  angularSpan: number
}

interface GlobeServerPoint {
  id: string
  countryCode: string
  region: string
  name: string
  host: string
  longitude: number
  latitude: number
  connected: boolean
}

interface PinEntry {
  server: GlobeServerPoint
  holder: THREE.Group
  coreMat: THREE.MeshBasicMaterial
  beamMat: THREE.MeshBasicMaterial
  ringMat: THREE.MeshBasicMaterial
  pulseRing: THREE.Mesh
  pulseMat: THREE.MeshBasicMaterial
  tag: HTMLButtonElement
  localAnchor: THREE.Vector3
  phase: number
}

interface VisibleLabelItem {
  el: HTMLButtonElement
  anchorX: number
  anchorY: number
  labelX: number
  labelY: number
  focused: boolean
}

interface CameraTween {
  start: number
  duration: number
  distance?: number
  local: THREE.Vector3 | null
  startPosition: THREE.Vector3
  endPosition?: THREE.Vector3
  source: "focus" | "reset"
}

interface PolarRebound {
  radius: number
  theta: number
  polar: number
  targetPolar: number
  vel: number
  lastTime: number
}

export interface DashboardGlobeProps {
  distribution: OverviewRegionCount[]
  selectedCountryCode: string | null
  selectedServerId?: string | null
  hoveredServerId?: string | null
  centerX?: number | null
  centerY?: number | null
  onSelectCountry: (country: string | null) => void
  onSelectServer?: (serverId: string | null, countryCode?: string | null) => void
}

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

/* Exact SphereGeometry-aligned lon/lat <-> XYZ (zero seam offset!) */
function lonLatToVec3(lonDeg: number, latDeg: number, r = EARTH_RADIUS) {
  const lon = THREE.MathUtils.degToRad(lonDeg)
  const lat = THREE.MathUtils.degToRad(latDeg)
  const cosLat = Math.cos(lat)
  return new THREE.Vector3(r * cosLat * Math.cos(lon), r * Math.sin(lat), -r * cosLat * Math.sin(lon))
}

function vec3ToLonLat(v: THREE.Vector3): [number, number] {
  const n = v.clone().normalize()
  const lat = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(n.y, -1, 1)))
  const lon = THREE.MathUtils.radToDeg(Math.atan2(-n.z, n.x))
  return [lon, lat]
}

function getPolygons(feature: GeoFeature) {
  return feature.geometry.coordinates
}

function pointInRing(lon: number, lat: number, ring: number[][]) {
  if (!ring || ring.length < 3) return false
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0]
    const yi = ring[i][1]
    const xj = ring[j][0]
    const yj = ring[j][1]
    const intersect = (yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-12) + xi
    if (intersect) inside = !inside
  }
  return inside
}

function featureContainsPoint(feature: GeoFeature, lon: number, lat: number) {
  for (const poly of getPolygons(feature)) {
    const [outer, ...holes] = poly
    if (!pointInRing(lon, lat, outer)) continue
    if (holes.some(h => pointInRing(lon, lat, h))) continue
    return true
  }
  return false
}

const CARTO_VERT = `
  varying vec2 vUv;
  varying vec3 vViewNormal;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`

const CARTO_FRAG = `
  precision highp float;
  uniform sampler2D uMap;
  uniform float uIsDark;
  varying vec2 vUv;
  varying vec3 vViewNormal;
  varying vec3 vViewDir;

  void main() {
    vec3 base = texture2D(uMap, vUv).rgb;
    vec3 n = normalize(vViewNormal);
    vec3 v = normalize(vViewDir);

    // Soft camera-anchored studio key light from upper-left for timeless 3D depth
    vec3 keyDir = normalize(vec3(-0.45, 0.55, 0.72));
    float ndl = clamp(dot(n, keyDir) * 0.5 + 0.5, 0.0, 1.0);
    float ndv = clamp(dot(n, v), 0.0, 1.0);
    float fresnel = pow(1.0 - ndv, 3.2);

    vec3 col;
    if (uIsDark > 0.5) {
      // Dark Cartographic Studio: even legibility everywhere + crisp sculpted rim
      float studio = mix(0.84, 1.10, smoothstep(0.15, 0.95, ndl));
      col = base * studio;
      col += vec3(0.14, 0.36, 0.58) * fresnel * 0.52;
    } else {
      // Light Cartographic Studio: clean alabaster ceramic volume
      float studio = mix(0.92, 1.03, smoothstep(0.15, 0.95, ndl));
      col = base * studio;
      // Soft cool-slate ambient edge contour
      col = mix(col, vec3(0.76, 0.83, 0.91), fresnel * 0.44);
    }

    gl_FragColor = vec4(col, 1.0);
  }
`

let cachedGeoModel: {
  geojson: GeoJson
  countryEntries: Map<string, CountryEntry>
  alpha2ToGroupId: Map<string, string>
  featureBboxes: FeatureBbox[]
} | null = null

function getGeoModel() {
  if (cachedGeoModel) return cachedGeoModel

  const geojson: GeoJson = {
    type: "FeatureCollection",
    features: (worldData as readonly WorldEntry[]).map(([name, iso2, iso3, rings]) => ({
      type: "Feature",
      properties: {
        name,
        iso2: iso2 || "-99",
        iso3: iso3 || "-99",
      },
      geometry: {
        type: "MultiPolygon",
        coordinates: rings.map(flat => {
          const ring: number[][] = []
          for (let i = 0; i < flat.length; i += 2) ring.push([flat[i] / 20, flat[i + 1] / 20])
          return [ring]
        }),
      },
    })),
  }

  const featureGroupMap = new Map<string, { groupId: string; group: { display_name: string } }>()
  for (const [groupId, group] of Object.entries(COUNTRY_GROUPS)) {
    for (const member of group.members) featureGroupMap.set(member, { groupId, group })
  }

  const countryEntries = new Map<string, CountryEntry>()
  const alpha2ToGroupId = new Map<string, string>()
  const featureBboxes: FeatureBbox[] = []

  for (const feature of geojson.features) {
    const props = feature.properties
    const name = props.name || "Unknown"
    const iso3 = props.iso3 || ""
    const iso2 = props.iso2 || ""
    const groupInfo = featureGroupMap.get(name) || {
      groupId: iso3 && iso3 !== "-99" ? iso3 : name,
      group: { display_name: name },
    }

    if (iso2 && iso2 !== "-99") alpha2ToGroupId.set(iso2.toUpperCase(), groupInfo.groupId)
    if (name === "Taiwan") alpha2ToGroupId.set("TW", groupInfo.groupId)

    let minLon = 180
    let maxLon = -180
    let minLat = 90
    let maxLat = -90
    const sumVec = new THREE.Vector3()
    let count = 0
    for (const poly of getPolygons(feature)) {
      for (const [lon, lat] of poly[0] || []) {
        if (lon < minLon) minLon = lon
        if (lon > maxLon) maxLon = lon
        if (lat < minLat) minLat = lat
        if (lat > maxLat) maxLat = lat
        sumVec.add(lonLatToVec3(lon, lat, 1))
        count += 1
      }
    }

    featureBboxes.push({
      feature,
      minLon,
      maxLon,
      minLat,
      maxLat,
      name,
      iso2: iso2 && iso2 !== "-99" ? iso2.toUpperCase() : "",
      groupId: groupInfo.groupId,
    })

    if (!countryEntries.has(groupInfo.groupId)) {
      countryEntries.set(groupInfo.groupId, {
        group: {
          id: groupInfo.groupId,
          alpha2: iso2 !== "-99" ? iso2.toUpperCase() : "",
          display_name: groupInfo.group.display_name,
        },
        features: [],
        center: new THREE.Vector3(),
        angularSpan: 0.2,
      })
    }
    const entry = countryEntries.get(groupInfo.groupId)!
    entry.features.push(feature)
    if (count > 0) entry.center.add(sumVec.normalize())
  }

  for (const entry of countryEntries.values()) {
    entry.center.normalize()
    let maxAng = 0.08
    for (const f of entry.features) {
      for (const poly of getPolygons(f)) {
        const ring = poly[0] || []
        const step = Math.max(1, Math.floor(ring.length / 40))
        for (let i = 0; i < ring.length; i += step) {
          const ang = entry.center.angleTo(lonLatToVec3(ring[i][0], ring[i][1], 1))
          if (ang < 1.1 && ang > maxAng) maxAng = ang
        }
      }
    }
    entry.angularSpan = maxAng
  }

  cachedGeoModel = { geojson, countryEntries, alpha2ToGroupId, featureBboxes }
  return cachedGeoModel
}

function renderCartographicTexture(geojson: GeoJson, mode: ThemeMode) {
  const W = 4096
  const H = 2048
  const canvas = document.createElement("canvas")
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext("2d")!
  const isDark = mode === "dark"

  // 1. Clean matte ocean base
  ctx.fillStyle = isDark ? "#0b111c" : "#e4eaf3"
  ctx.fillRect(0, 0, W, H)

  // 2. Whisper-subtle 15° ocean graticule baked cleanly
  ctx.strokeStyle = isDark ? "rgba(148, 163, 184, 0.055)" : "rgba(15, 23, 42, 0.042)"
  ctx.lineWidth = 1
  for (let lon = -180; lon <= 180; lon += 15) {
    const x = ((lon + 180) / 360) * W
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, H)
    ctx.stroke()
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    const y = ((90 - lat) / 180) * H
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(W, y)
    ctx.stroke()
  }

  const traceFeature = (feature: GeoFeature) => {
    ctx.beginPath()
    for (const poly of getPolygons(feature)) {
      for (const ring of poly) {
        if (!ring.length) continue
        for (let i = 0; i < ring.length; i += 1) {
          const x = ((ring[i][0] + 180) / 360) * W
          const y = ((90 - ring[i][1]) / 180) * H
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        ctx.closePath()
      }
    }
  }

  // 3. Soft coastal shelf outer halo (Apple Maps / Mapbox depth cue)
  ctx.save()
  ctx.lineJoin = "round"
  ctx.strokeStyle = isDark ? "rgba(56, 189, 248, 0.09)" : "rgba(2, 132, 199, 0.07)"
  ctx.lineWidth = 7
  for (const f of geojson.features) {
    traceFeature(f)
    ctx.stroke()
  }
  ctx.strokeStyle = isDark ? "rgba(56, 189, 248, 0.14)" : "rgba(15, 23, 42, 0.06)"
  ctx.lineWidth = 2.6
  for (const f of geojson.features) {
    traceFeature(f)
    ctx.stroke()
  }
  ctx.restore()

  // 4. Crisp modern vector landmass fills
  const landFill = isDark ? "#182233" : "#fbfcfe"
  const borderStroke = isDark ? "rgba(148, 163, 184, 0.32)" : "rgba(100, 116, 139, 0.34)"

  const patCanvas = document.createElement("canvas")
  patCanvas.width = 12
  patCanvas.height = 12
  const pctx = patCanvas.getContext("2d")!
  pctx.fillStyle = landFill
  pctx.fillRect(0, 0, 12, 12)
  pctx.fillStyle = isDark ? "rgba(148, 163, 184, 0.075)" : "rgba(15, 23, 42, 0.042)"
  pctx.fillRect(5, 5, 1.5, 1.5)
  const landPattern = ctx.createPattern(patCanvas, "repeat") ?? landFill

  ctx.fillStyle = landPattern
  ctx.strokeStyle = borderStroke
  ctx.lineWidth = 1.1
  ctx.lineJoin = "round"
  for (const f of geojson.features) {
    traceFeature(f)
    ctx.fill("evenodd")
    ctx.stroke()
  }

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  tex.needsUpdate = true
  return tex
}

function disposeObject3D(root: THREE.Object3D) {
  root.traverse((obj: THREE.Object3D) => {
    const mesh = obj as THREE.Mesh
    mesh.geometry?.dispose?.()
    if (Array.isArray(mesh.material)) {
      mesh.material.forEach((mat: THREE.Material) => mat.dispose())
    } else {
      mesh.material?.dispose?.()
    }
  })
}

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

function relaxMapLabels(visibleItems: VisibleLabelItem[], svgEl: SVGSVGElement | null, theme: ThemeMode) {
  visibleItems.sort((a, b) => a.anchorY - b.anchorY)
  const minDy = 27
  const minDx = 158
  visibleItems.forEach(item => {
    item.labelX = item.anchorX
    item.labelY = item.anchorY - 22
  })
  for (let iter = 0; iter < 5; iter += 1) {
    for (let i = 0; i < visibleItems.length; i += 1) {
      for (let j = i + 1; j < visibleItems.length; j += 1) {
        const a = visibleItems[i]
        const b = visibleItems[j]
        if (Math.abs(b.labelX - a.labelX) < minDx && Math.abs(b.labelY - a.labelY) < minDy) {
          const push = (minDy - Math.abs(b.labelY - a.labelY)) * 0.54
          a.labelY -= push
          b.labelY += push
        }
      }
    }
  }
  const strokeCol = theme === "light" ? "rgba(15, 23, 42, 0.34)" : "rgba(148, 163, 184, 0.42)"
  const focusCol = theme === "light" ? "rgba(15, 23, 42, 0.72)" : "rgba(238, 242, 247, 0.72)"
  let paths = ""
  visibleItems.forEach(item => {
    item.el.style.transform = `translate3d(${item.labelX.toFixed(1)}px, ${item.labelY.toFixed(1)}px, 0) translate(-50%, -50%)`
    if (Math.hypot(item.labelX - item.anchorX, item.labelY - item.anchorY) > 13) {
      paths += `<line x1="${item.anchorX.toFixed(1)}" y1="${item.anchorY.toFixed(1)}" x2="${item.labelX.toFixed(1)}" y2="${(item.labelY + 10).toFixed(1)}" stroke="${item.focused ? focusCol : strokeCol}" stroke-width="1" />`
    }
  })
  if (svgEl) svgEl.innerHTML = paths
}

function buildServerPoints(
  distribution: OverviewRegionCount[],
  geo: ReturnType<typeof getGeoModel>,
): GlobeServerPoint[] {
  const result: GlobeServerPoint[] = []
  for (const region of distribution) {
    const code = region.country_code.trim().toUpperCase()
    const groupId = geo.alpha2ToGroupId.get(code)
    const entry = groupId ? geo.countryEntries.get(groupId) : undefined
    const coord = getCountryCoord(code) ?? (entry ? vec3ToLonLat(entry.center) : null)
    if (!coord) continue

    const count = region.servers.length
    const isMicroRegion = code === "HK" || code === "SG" || code === "MO" || (entry && entry.angularSpan < 0.04)
    const baseSpread = isMicroRegion
      ? 0.22
      : THREE.MathUtils.clamp((entry?.angularSpan ?? 0.12) * 8.5, 0.45, 2.2)

    region.servers.forEach((server, index) => {
      let lon = coord[0]
      let lat = coord[1]
      if (count > 1) {
        const angle = (index / count) * Math.PI * 2 + 0.45
        const ring = Math.floor(index / 8) + 1
        const radius = baseSpread * (count <= 3 ? 0.65 : 0.85) * (0.65 + ring * 0.35)
        const cosLat = Math.max(0.35, Math.cos(THREE.MathUtils.degToRad(coord[1])))
        lon = coord[0] + (Math.cos(angle) * radius) / cosLat
        lat = THREE.MathUtils.clamp(coord[1] + Math.sin(angle) * radius * 0.72, -82, 82)
      }
      result.push({
        id: server.id,
        countryCode: code,
        region: region.region,
        name: server.name || server.host,
        host: server.host,
        longitude: lon,
        latitude: lat,
        connected: server.connected,
      })
    })
  }
  return result
}

export function DashboardGlobe({
  distribution,
  selectedCountryCode,
  selectedServerId = null,
  hoveredServerId = null,
  centerX = null,
  centerY = null,
  onSelectCountry,
  onSelectServer,
}: DashboardGlobeProps) {
  const { t, i18n } = useTranslation("dashboard")
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasHostRef = useRef<HTMLDivElement>(null)
  const labelsSvgRef = useRef<SVGSVGElement>(null)
  const labelsLayerRef = useRef<HTMLDivElement>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const [webglFailed, setWebglFailed] = useState(false)

  const geo = useMemo(() => getGeoModel(), [])
  const servers = useMemo(() => buildServerPoints(distribution, geo), [distribution, geo])

  const callbacksRef = useRef({
    onSelectCountry,
    onSelectServer,
    t,
    language: i18n.language,
    availableCountries: new Set<string>(),
    regionCounts: new Map<string, number>(),
  })
  callbacksRef.current.onSelectCountry = onSelectCountry
  callbacksRef.current.onSelectServer = onSelectServer
  callbacksRef.current.t = t
  callbacksRef.current.language = i18n.language
  callbacksRef.current.availableCountries = new Set(distribution.map(item => item.country_code.trim().toUpperCase()))
  callbacksRef.current.regionCounts = new Map(distribution.map(item => [item.country_code.trim().toUpperCase(), item.count]))

  const centerXRef = useRef<number | null>(centerX)
  centerXRef.current = centerX
  const centerYRef = useRef<number | null>(centerY)
  centerYRef.current = centerY

  const hoveredExternalRef = useRef<string | null>(hoveredServerId)
  hoveredExternalRef.current = hoveredServerId

  const initialStateRef = useRef({ servers, selectedCountryCode, selectedServerId })
  initialStateRef.current = { servers, selectedCountryCode, selectedServerId }

  const apiRef = useRef<{
    syncServers: (nextServers: GlobeServerPoint[]) => void
    syncSelection: (country: string | null, serverId: string | null) => void
    syncCenterX: (immediate?: boolean) => void
  } | null>(null)

  useEffect(() => {
    const container = containerRef.current
    const canvasHost = canvasHostRef.current
    const labelsSvg = labelsSvgRef.current
    const labelsLayer = labelsLayerRef.current
    const tooltipEl = tooltipRef.current
    if (!container || !canvasHost || !labelsSvg || !labelsLayer || !tooltipEl) return

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" })
    } catch {
      setWebglFailed(true)
      return
    }

    renderer.autoClear = true
    renderer.setClearColor(0x000000, 0)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    canvasHost.replaceChildren(renderer.domElement)
    renderer.domElement.className = "console-globe-webgl"

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(35, 1, 0.05, 220)
    camera.position.copy(GLOBAL_CAMERA_POSITION)

    const earthGroup = new THREE.Group()
    earthGroup.rotation.y = THREE.MathUtils.degToRad(-25)
    scene.add(earthGroup)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.075
    controls.rotateSpeed = 0.45
    controls.zoomSpeed = 0.56
    controls.minDistance = 8.4
    controls.maxDistance = 36
    controls.minPolarAngle = THREE.MathUtils.degToRad(6)
    controls.maxPolarAngle = THREE.MathUtils.degToRad(174)
    controls.enablePan = false
    controls.target.set(0, 0, 0)

    const readTheme = (): ThemeMode => (document.documentElement.classList.contains("dark") ? "dark" : "light")
    let theme: ThemeMode = readTheme()

    const textures: { light?: THREE.CanvasTexture; dark?: THREE.CanvasTexture } = {}
    const getTexture = (mode: ThemeMode) => {
      if (!textures[mode]) textures[mode] = renderCartographicTexture(geo.geojson, mode)
      return textures[mode]!
    }

    const cartoUniforms = {
      uMap: { value: getTexture(theme) },
      uIsDark: { value: theme === "dark" ? 1.0 : 0.0 },
    }
    const sphereMat = new THREE.ShaderMaterial({
      vertexShader: CARTO_VERT,
      fragmentShader: CARTO_FRAG,
      uniforms: cartoUniforms,
    })
    const earthSphere = new THREE.Mesh(new THREE.SphereGeometry(EARTH_RADIUS, 96, 64), sphereMat)
    earthGroup.add(earthSphere)

    // LOD Layer 1 & Layer 2 progressive 3D vector grids (30° macro + 10° meso)
    const macroGridMat = new THREE.LineBasicMaterial({
      color: theme === "dark" ? 0x94a3b8 : 0x475569,
      transparent: true,
      opacity: theme === "dark" ? 0.08 : 0.075,
      depthWrite: false,
    })
    const mesoGridMat = new THREE.LineBasicMaterial({
      color: theme === "dark" ? 0x38bdf8 : 0x0284c7,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })
    const macroGroup = new THREE.Group()
    const mesoGroup = new THREE.Group()
    const rG = EARTH_RADIUS * 1.003
    for (let lat = -70; lat <= 70; lat += 10) {
      const isMacro = lat % 30 === 0
      const pts: THREE.Vector3[] = []
      for (let lon = -180; lon <= 180; lon += 3) pts.push(lonLatToVec3(lon, lat, rG))
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), isMacro ? macroGridMat : mesoGridMat)
      ;(isMacro ? macroGroup : mesoGroup).add(line)
    }
    for (let lon = -180; lon < 180; lon += 10) {
      const isMacro = lon % 30 === 0
      const pts: THREE.Vector3[] = []
      for (let lat = -82; lat <= 82; lat += 3) pts.push(lonLatToVec3(lon, lat, rG))
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), isMacro ? macroGridMat : mesoGridMat)
      ;(isMacro ? macroGroup : mesoGroup).add(line)
    }
    earthGroup.add(macroGroup, mesoGroup)

    const pinsGroup = new THREE.Group()
    earthGroup.add(pinsGroup)

    let currentServers: GlobeServerPoint[] = []
    const serverPins = new Map<string, PinEntry>()
    let serverHitMeshes: THREE.Mesh[] = []

    let activeCountryGroup: THREE.Group | null = null
    let serverLodGroup: THREE.Group | null = null
    let activeArcGroup: THREE.Group | null = null
    let activeArcPulse: THREE.Mesh | null = null
    let activeArcCurve: THREE.CatmullRomCurve3 | null = null

    let mode: GlobeMode = "GLOBAL"
    let activeGroupId: string | null = null
    let activeCountryCode: string | null = null
    let activeServerId: string | null = null
    let pointerHoveredServerId: string | null = null
    let rotationEnabled = true

    const viewOffset = { x: 0, y: 0, targetX: 0, targetY: 0 }
    let cameraTween: CameraTween | null = null
    let polarRebound: PolarRebound | null = null
    let globalView: { position: THREE.Vector3 } | null = null

    const clock = new THREE.Clock()
    const pointer = new THREE.Vector2()
    const raycaster = new THREE.Raycaster()
    let pointerDown: { x: number; y: number; moved: boolean } | null = null

    const statusColor = (connected: boolean) => {
      const meta = connected ? STATUS_META.connected : STATUS_META.online
      return theme === "dark" ? meta.colorDark : meta.colorLight
    }

    const statusHex = (connected: boolean) => {
      const meta = connected ? STATUS_META.connected : STATUS_META.online
      return theme === "dark" ? meta.hexDark : meta.hexLight
    }

    const computeTargetOffsetX = () => {
      const w = container.clientWidth
      const cx = centerXRef.current
      if (!w || cx == null || cx <= 0) return 0
      return THREE.MathUtils.clamp((w / 2 - cx) / w, -0.42, 0.42)
    }

    const computeTargetOffsetY = () => {
      const h = container.clientHeight
      const cy = centerYRef.current
      if (!h || cy == null || cy <= 0) return 0
      return THREE.MathUtils.clamp((h / 2 - cy) / h, -0.42, 0.42)
    }

    const updateCameraOffset = (immediate = false) => {
      const w = container.clientWidth
      const h = container.clientHeight
      if (!w || !h) return
      viewOffset.targetX = computeTargetOffsetX()
      viewOffset.targetY = computeTargetOffsetY()
      if (immediate) {
        viewOffset.x = viewOffset.targetX
        viewOffset.y = viewOffset.targetY
      } else {
        viewOffset.x += (viewOffset.targetX - viewOffset.x) * 0.12
        viewOffset.y += (viewOffset.targetY - viewOffset.y) * 0.12
      }
      camera.setViewOffset(w, h, w * viewOffset.x, h * viewOffset.y, w, h)
    }

    const clearCountryHighlight = () => {
      if (activeCountryGroup) {
        earthGroup.remove(activeCountryGroup)
        disposeObject3D(activeCountryGroup)
        activeCountryGroup = null
      }
    }

    const rebuildCountryHighlight = (groupId: string, intensity = 1.0) => {
      clearCountryHighlight()
      const entry = geo.countryEntries.get(groupId)
      if (!entry) return

      const isDark = theme === "dark"
      const group = new THREE.Group()
      const rCore = EARTH_RADIUS * 1.0055
      const rGlow = EARTH_RADIUS * 1.0075

      const coreMat = new THREE.LineBasicMaterial({
        color: isDark ? 0x7dd3fc : 0x0284c7,
        transparent: true,
        opacity: 0.92 * intensity,
        depthWrite: false,
      })
      const glowMat = new THREE.LineBasicMaterial({
        color: isDark ? 0x38bdf8 : 0x0ea5e9,
        transparent: true,
        opacity: (isDark ? 0.38 : 0.28) * intensity,
        depthWrite: false,
      })

      for (const f of entry.features) {
        for (const poly of getPolygons(f)) {
          for (const ring of poly) {
            if (ring.length < 3) continue
            const ptsCore: THREE.Vector3[] = []
            const ptsGlow: THREE.Vector3[] = []
            for (const [lon, lat] of ring) {
              ptsCore.push(lonLatToVec3(lon, lat, rCore))
              ptsGlow.push(lonLatToVec3(lon, lat, rGlow))
            }
            const l1 = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(ptsCore), coreMat)
            const l2 = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(ptsGlow), glowMat)
            l1.renderOrder = 31
            l2.renderOrder = 30
            group.add(l1, l2)
          }
        }
      }

      earthGroup.add(group)
      activeCountryGroup = group
    }

    const clearServerMicroLayer = () => {
      if (serverLodGroup) {
        earthGroup.remove(serverLodGroup)
        disposeObject3D(serverLodGroup)
        serverLodGroup = null
      }
    }

    const buildServerMicroLayer = (srv: GlobeServerPoint | null) => {
      clearServerMicroLayer()
      if (!srv) return

      const isDark = theme === "dark"
      const group = new THREE.Group()
      const r = EARTH_RADIUS * 1.0065

      const centerDir = lonLatToVec3(srv.longitude, srv.latitude, 1).normalize()
      const north = new THREE.Vector3(0, 1, 0)
      const east = new THREE.Vector3().crossVectors(north, centerDir).normalize()
      const tangentNorth = new THREE.Vector3().crossVectors(centerDir, east).normalize()

      const accentHex = isDark ? 0x38bdf8 : 0x0284c7
      const subtleHex = isDark ? 0x94a3b8 : 0x475569

      // Geodesic range circles: 250km (~2.25°) & 550km (~4.95°)
      ;[2.25, 4.95].forEach((degRad, idx) => {
        const ang = THREE.MathUtils.degToRad(degRad)
        const pts: THREE.Vector3[] = []
        for (let i = 0; i <= 72; i += 1) {
          const a = (i / 72) * Math.PI * 2
          const dir = centerDir
            .clone()
            .multiplyScalar(Math.cos(ang))
            .addScaledVector(east, Math.sin(ang) * Math.cos(a))
            .addScaledVector(tangentNorth, Math.sin(ang) * Math.sin(a))
            .normalize()
          pts.push(dir.multiplyScalar(r))
        }
        const mat = new THREE.LineBasicMaterial({
          color: idx === 0 ? accentHex : subtleHex,
          transparent: true,
          opacity: idx === 0 ? 0.65 : 0.34,
          depthWrite: false,
        })
        const circle = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), mat)
        circle.renderOrder = 32
        group.add(circle)
      })

      // Intersecting precision Lat/Lon crosshair arcs (±6.5°)
      const crossMat = new THREE.LineBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
      })
      const lonPts: THREE.Vector3[] = []
      const latPts: THREE.Vector3[] = []
      for (let d = -6.5; d <= 6.5; d += 0.5) {
        lonPts.push(
          lonLatToVec3(
            srv.longitude + d / Math.max(0.25, Math.cos(THREE.MathUtils.degToRad(srv.latitude))),
            srv.latitude,
            r,
          ),
        )
        latPts.push(lonLatToVec3(srv.longitude, THREE.MathUtils.clamp(srv.latitude + d, -85, 85), r))
      }
      group.add(
        new THREE.Line(new THREE.BufferGeometry().setFromPoints(lonPts), crossMat),
        new THREE.Line(new THREE.BufferGeometry().setFromPoints(latPts), crossMat),
      )

      earthGroup.add(group)
      serverLodGroup = group
    }

    const clearActiveSshArc = () => {
      if (activeArcGroup) {
        earthGroup.remove(activeArcGroup)
        disposeObject3D(activeArcGroup)
        activeArcGroup = null
        activeArcPulse = null
        activeArcCurve = null
      }
    }

    const rebuildActiveSshArc = (srv: GlobeServerPoint | null) => {
      clearActiveSshArc()
      if (!srv || !srv.connected) return

      const useFallback = Math.hypot(srv.longitude - CLIENT_ORIGIN.longitude, srv.latitude - CLIENT_ORIGIN.latitude) < 2
      const vStart = lonLatToVec3(
        useFallback ? CLIENT_ORIGIN.fallbackLon : CLIENT_ORIGIN.longitude,
        useFallback ? CLIENT_ORIGIN.fallbackLat : CLIENT_ORIGIN.latitude,
        1,
      ).normalize()
      const vEnd = lonLatToVec3(srv.longitude, srv.latitude, 1).normalize()
      const angle = vStart.angleTo(vEnd)
      const apex = EARTH_RADIUS * (1.02 + Math.min(0.26, angle * 0.14))

      const q = new THREE.Quaternion().setFromUnitVectors(vStart, vEnd)
      const pts: THREE.Vector3[] = []
      for (let i = 0; i <= 64; i += 1) {
        const frac = i / 64
        const dir = vStart.clone().applyQuaternion(new THREE.Quaternion().slerp(q, frac)).normalize()
        pts.push(dir.multiplyScalar(EARTH_RADIUS * 1.006 + Math.sin(frac * Math.PI) * (apex - EARTH_RADIUS * 1.006)))
      }

      const curve = new THREE.CatmullRomCurve3(pts)
      const colHex = statusHex(true)
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: colHex, transparent: true, opacity: 0.7, depthWrite: false }),
      )
      const pulseDot = new THREE.Mesh(
        new THREE.SphereGeometry(0.042, 12, 12),
        new THREE.MeshBasicMaterial({ color: colHex }),
      )

      const group = new THREE.Group()
      group.add(line, pulseDot)
      earthGroup.add(group)
      activeArcGroup = group
      activeArcPulse = pulseDot
      activeArcCurve = curve
    }

    const settleControls = () => {
      const pos = camera.position.clone()
      const quat = camera.quaternion.clone()
      const damping = controls.enableDamping
      controls.enableDamping = false
      controls.update()
      controls.enableDamping = damping
      camera.position.copy(pos)
      camera.quaternion.copy(quat)
    }

    const pauseControls = () => {
      settleControls()
      controls.enabled = false
    }

    const resumeControls = () => {
      controls.target.set(0, 0, 0)
      controls.enabled = true
      controls.enableDamping = true
      controls.update()
    }

    const constrainPolar = (dir: THREE.Vector3) => {
      const sph = new THREE.Spherical().setFromVector3(dir)
      sph.phi = THREE.MathUtils.clamp(sph.phi, Math.PI / 2 - POLAR_SAFE_TILT, Math.PI / 2 + POLAR_SAFE_TILT)
      return new THREE.Vector3().setFromSpherical(sph).normalize()
    }

    const flyToLocalVector = (localVec: THREE.Vector3, duration: number, distance: number) => {
      polarRebound = null
      pauseControls()
      controls.target.set(0, 0, 0)
      cameraTween = {
        start: performance.now(),
        duration,
        distance,
        local: localVec.clone().normalize(),
        startPosition: camera.position.clone(),
        source: "focus",
      }
    }

    const enterGlobal = (notify: boolean) => {
      mode = "GLOBAL"
      activeCountryCode = null
      activeGroupId = null
      activeServerId = null
      clearCountryHighlight()
      clearServerMicroLayer()
      clearActiveSshArc()

      polarRebound = null
      pauseControls()
      rotationEnabled = true

      const curDir = camera.position.clone().normalize()
      cameraTween = {
        start: performance.now(),
        duration: 1150,
        local: null,
        startPosition: camera.position.clone(),
        endPosition: globalView?.position.clone() || curDir.multiplyScalar(25.2),
        source: "reset",
      }

      if (notify) {
        callbacksRef.current.onSelectServer?.(null, null)
        callbacksRef.current.onSelectCountry(null)
      }
    }

    const focusCountryByCode = (alpha2: string, explicitGroupId: string | null, notify: boolean) => {
      const normalized = alpha2.trim().toUpperCase()
      const groupId = explicitGroupId || geo.alpha2ToGroupId.get(normalized) || null
      const entry = groupId ? geo.countryEntries.get(groupId) : undefined
      const known = COUNTRY_FOCUS_OVERRIDES[normalized]
      const fallbackCoord = getCountryCoord(normalized)
      if (!entry && !known && !fallbackCoord) return false

      if (!globalView) {
        settleControls()
        globalView = { position: camera.position.clone() }
      }

      clearServerMicroLayer()
      clearActiveSshArc()

      mode = "COUNTRY"
      activeGroupId = groupId
      activeCountryCode = normalized || entry?.group.alpha2 || groupId
      activeServerId = null
      rotationEnabled = false

      if (groupId) rebuildCountryHighlight(groupId, 1.0)
      else clearCountryHighlight()

      const dynamicDist =
        known?.focusDist ?? THREE.MathUtils.clamp(9.4 + (entry?.angularSpan ?? 0.14) * 10.2, 10.2, 15.2)
      const focusVec = known?.center
        ? lonLatToVec3(known.center[0], known.center[1], 1)
        : entry
          ? entry.center
          : lonLatToVec3(fallbackCoord![0], fallbackCoord![1], 1)

      flyToLocalVector(focusVec, 1250, dynamicDist)

      if (notify) {
        callbacksRef.current.onSelectServer?.(null, activeCountryCode)
        if (activeCountryCode && callbacksRef.current.availableCountries.has(activeCountryCode)) {
          callbacksRef.current.onSelectCountry(activeCountryCode)
        }
      }
      return true
    }

    const focusServer = (serverId: string, notify: boolean) => {
      const srv = currentServers.find(s => s.id === serverId)
      if (!srv) return false

      if (!globalView) {
        settleControls()
        globalView = { position: camera.position.clone() }
      }

      const groupId = geo.alpha2ToGroupId.get(srv.countryCode) || null
      mode = "SERVER"
      activeServerId = srv.id
      activeCountryCode = srv.countryCode
      activeGroupId = groupId
      rotationEnabled = false

      if (groupId) rebuildCountryHighlight(groupId, 0.55)
      else clearCountryHighlight()
      buildServerMicroLayer(srv)
      rebuildActiveSshArc(srv)

      flyToLocalVector(lonLatToVec3(srv.longitude, srv.latitude, 1), 1150, 5.2)

      if (notify) {
        if (callbacksRef.current.availableCountries.has(srv.countryCode)) {
          callbacksRef.current.onSelectCountry(srv.countryCode)
        }
        callbacksRef.current.onSelectServer?.(srv.id, srv.countryCode)
      }
      return true
    }

    const renderTagInnerHtml = (srv: GlobeServerPoint) => {
      const col = statusColor(srv.connected)
      const statusText = srv.connected ? callbacksRef.current.t("statusConnected") : callbacksRef.current.t("statusDisconnected")
      return `<span class="console-globe-sig-dot" style="background:${col}"></span><span>${escapeHtml(srv.name)}</span><span class="console-globe-tag-sub">${escapeHtml(statusText)}</span>`
    }

    const refreshPinStyles = () => {
      for (const pin of serverPins.values()) {
        const hex = statusHex(pin.server.connected)
        pin.coreMat.color.setHex(hex)
        pin.beamMat.color.setHex(hex)
        pin.ringMat.color.setHex(hex)
        pin.pulseMat.color.setHex(hex)
        pin.tag.innerHTML = renderTagInnerHtml(pin.server)
      }
    }

    const rebuildPins = (nextServers: GlobeServerPoint[]) => {
      currentServers = nextServers
      for (const pin of serverPins.values()) {
        pin.tag.remove()
      }
      serverPins.clear()
      serverHitMeshes = []
      while (pinsGroup.children.length > 0) {
        const child = pinsGroup.children[0]
        pinsGroup.remove(child)
        disposeObject3D(child)
      }
      labelsSvg.innerHTML = ""

      const up = new THREE.Vector3(0, 1, 0)
      for (const srv of nextServers) {
        const hex = statusHex(srv.connected)
        const normal = lonLatToVec3(srv.longitude, srv.latitude, 1.0).normalize()
        const surfacePos = normal.clone().multiplyScalar(EARTH_RADIUS * 1.004)

        const holder = new THREE.Group()
        holder.position.copy(surfacePos)
        holder.quaternion.setFromUnitVectors(up, normal)

        const coreMat = new THREE.MeshBasicMaterial({ color: hex })
        const core = new THREE.Mesh(new THREE.SphereGeometry(0.038, 14, 14), coreMat)
        core.position.y = 0.015

        const beamH = 0.16
        const beamMat = new THREE.MeshBasicMaterial({
          color: hex,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
        })
        const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.012, beamH, 8), beamMat)
        beam.position.y = beamH / 2

        const ringMat = new THREE.MeshBasicMaterial({
          color: hex,
          transparent: true,
          opacity: 0.82,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
        const baseRing = new THREE.Mesh(new THREE.RingGeometry(0.048, 0.064, 24), ringMat)
        baseRing.rotation.x = -Math.PI / 2
        baseRing.position.y = 0.008

        const pulseMat = new THREE.MeshBasicMaterial({
          color: hex,
          transparent: true,
          opacity: 0.6,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
        const pulseRing = new THREE.Mesh(new THREE.RingGeometry(0.068, 0.08, 28), pulseMat)
        pulseRing.rotation.x = -Math.PI / 2
        pulseRing.position.y = 0.01

        const hitMesh = new THREE.Mesh(
          new THREE.SphereGeometry(0.22, 10, 10),
          new THREE.MeshBasicMaterial({ visible: false }),
        )
        hitMesh.position.y = 0.08
        hitMesh.userData = { serverId: srv.id, server: srv }
        serverHitMeshes.push(hitMesh)

        holder.add(core, beam, baseRing, pulseRing, hitMesh)
        pinsGroup.add(holder)

        const tag = document.createElement("button")
        tag.type = "button"
        tag.className = "console-globe-tag"
        tag.style.opacity = "0"
        tag.style.pointerEvents = "none"
        tag.innerHTML = renderTagInnerHtml(srv)
        tag.addEventListener("click", () => focusServer(srv.id, true))
        labelsLayer.appendChild(tag)

        serverPins.set(srv.id, {
          server: srv,
          holder,
          coreMat,
          beamMat,
          ringMat,
          pulseRing,
          pulseMat,
          tag,
          localAnchor: normal.clone().multiplyScalar(EARTH_RADIUS * 1.006 + beamH),
          phase: Math.random() * Math.PI * 2,
        })
      }

      if (mode === "SERVER" && activeServerId) {
        const focused = currentServers.find(s => s.id === activeServerId) ?? null
        buildServerMicroLayer(focused)
        rebuildActiveSshArc(focused)
      }
    }

    const setTheme = (nextTheme: ThemeMode) => {
      theme = nextTheme
      const isDark = theme === "dark"
      cartoUniforms.uMap.value = getTexture(theme)
      cartoUniforms.uIsDark.value = isDark ? 1.0 : 0.0
      macroGridMat.color.setHex(isDark ? 0x94a3b8 : 0x475569)
      macroGridMat.opacity = isDark ? 0.08 : 0.075
      mesoGridMat.color.setHex(isDark ? 0x38bdf8 : 0x0284c7)
      refreshPinStyles()
      if (activeGroupId) rebuildCountryHighlight(activeGroupId, mode === "SERVER" ? 0.55 : 1.0)
      if (mode === "SERVER" && activeServerId) {
        const s = currentServers.find(x => x.id === activeServerId) ?? null
        if (s) {
          buildServerMicroLayer(s)
          rebuildActiveSshArc(s)
        }
      }
    }

    const pickAtClientPoint = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect()
      if (!rect.width || !rect.height) return null
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)

      const sphereHits = raycaster.intersectObject(earthSphere, false)
      const sphereDist = sphereHits.length ? sphereHits[0].distance : Infinity

      const pinHits = raycaster.intersectObjects(serverHitMeshes, false)
      const frontPin = pinHits.find((h: { distance: number }) => h.distance <= sphereDist + 0.45)
      if (frontPin) {
        return { type: "server" as const, server: frontPin.object.userData.server as GlobeServerPoint }
      }

      if (!sphereHits.length) return null
      const localPt = earthGroup.worldToLocal(sphereHits[0].point.clone())
      const [lon, lat] = vec3ToLonLat(localPt)

      for (const item of geo.featureBboxes) {
        if (lon < item.minLon || lon > item.maxLon || lat < item.minLat || lat > item.maxLat) continue
        if (featureContainsPoint(item.feature, lon, lat)) {
          return { type: "country" as const, ...item }
        }
      }
      return { type: "ocean" as const }
    }

    const onControlsEnd = () => {
      if (cameraTween || pointerDown) return
      settleControls()
      const sph = new THREE.Spherical().setFromVector3(camera.position)
      const clamped = THREE.MathUtils.clamp(sph.phi, Math.PI / 2 - POLAR_SAFE_TILT, Math.PI / 2 + POLAR_SAFE_TILT)
      if (Math.abs(clamped - sph.phi) > 0.001) {
        polarRebound = {
          radius: sph.radius,
          theta: sph.theta,
          polar: sph.phi,
          targetPolar: clamped,
          vel: 0,
          lastTime: performance.now(),
        }
      }
    }
    controls.addEventListener("end", onControlsEnd)

    const onPointerDown = (e: PointerEvent) => {
      pointerDown = { x: e.clientX, y: e.clientY, moved: false }
      renderer.domElement.style.cursor = "grabbing"
      tooltipEl.classList.remove("is-visible")
    }

    const onPointerMove = (e: PointerEvent) => {
      if (pointerDown) {
        const dx = e.clientX - pointerDown.x
        const dy = e.clientY - pointerDown.y
        if (dx * dx + dy * dy > 36) pointerDown.moved = true
        return
      }
      const rect = container.getBoundingClientRect()
      const mx = e.clientX - rect.left
      const my = e.clientY - rect.top
      const hit = pickAtClientPoint(e.clientX, e.clientY)

      if (hit?.type === "server") {
        const s = hit.server
        pointerHoveredServerId = s.id
        renderer.domElement.style.cursor = "pointer"
        const regionLabel = formatRegionName(s.countryCode, s.region, callbacksRef.current.language)
        const statusLabel = s.connected
          ? callbacksRef.current.t("statusConnected")
          : callbacksRef.current.t("statusDisconnected")
        tooltipEl.innerHTML = `<strong class="console-globe-tooltip-title">${escapeHtml(s.name)}</strong><span class="console-globe-tooltip-sub">${escapeHtml(regionLabel)} · ${escapeHtml(s.host)} · ${escapeHtml(statusLabel)}</span>`
        tooltipEl.style.transform = `translate3d(${Math.min(mx + 14, Math.max(12, rect.width - 200))}px, ${Math.max(12, my - 14)}px, 0)`
        tooltipEl.classList.add("is-visible")
      } else if (hit?.type === "country") {
        pointerHoveredServerId = null
        renderer.domElement.style.cursor = "pointer"
        const count = callbacksRef.current.regionCounts.get(hit.iso2) ?? 0
        const label = formatRegionName(hit.iso2, hit.name, callbacksRef.current.language)
        const sub = count > 0 ? callbacksRef.current.t("mapServerCount", { count }) : "0"
        tooltipEl.innerHTML = `<strong>${escapeHtml(label)}</strong><span class="console-globe-tooltip-sub">${escapeHtml(sub)}</span>`
        tooltipEl.style.transform = `translate3d(${Math.min(mx + 14, Math.max(12, rect.width - 200))}px, ${Math.max(12, my - 14)}px, 0)`
        tooltipEl.classList.add("is-visible")
      } else {
        pointerHoveredServerId = null
        renderer.domElement.style.cursor = "grab"
        tooltipEl.classList.remove("is-visible")
      }
    }

    const onPointerLeave = () => {
      pointerHoveredServerId = null
      tooltipEl.classList.remove("is-visible")
    }

    const onPointerUp = (e: PointerEvent) => {
      renderer.domElement.style.cursor = "grab"
      const down = pointerDown
      pointerDown = null
      if (!down || down.moved) return
      if ((e.clientX - down.x) ** 2 + (e.clientY - down.y) ** 2 > 36) return

      const hit = pickAtClientPoint(e.clientX, e.clientY)
      if (!hit || hit.type === "ocean") {
        if (mode !== "GLOBAL") enterGlobal(true)
        return
      }
      if (hit.type === "server") {
        focusServer(hit.server.id, true)
        return
      }
      if (hit.type === "country") {
        if (mode === "COUNTRY" && activeGroupId === hit.groupId) {
          enterGlobal(true)
        } else {
          focusCountryByCode(hit.iso2, hit.groupId, true)
        }
      }
    }

    const onPointerCancel = () => {
      pointerDown = null
      renderer.domElement.style.cursor = "grab"
    }

    // Keep top overview stats buttons interactive when the globe does not cover them.
    const frameEl = container.closest(".console-frame")
    const onFramePointerMove = (e: PointerEvent) => {
      if (pointerDown) {
        if (renderer.domElement.style.pointerEvents === "none") renderer.domElement.style.pointerEvents = ""
        return
      }
      const stack = document.elementsFromPoint(e.clientX, e.clientY)
      const overStatAction = stack.some(node => node instanceof HTMLElement && Boolean(node.closest(".console-stats button")))
      if (!overStatAction) {
        if (renderer.domElement.style.pointerEvents === "none") renderer.domElement.style.pointerEvents = ""
        return
      }
      const hit = pickAtClientPoint(e.clientX, e.clientY)
      const coveredByGlobe = hit !== null
      renderer.domElement.style.pointerEvents = coveredByGlobe ? "" : "none"
      if (!coveredByGlobe) tooltipEl.classList.remove("is-visible")
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return
      if (mode === "SERVER" && activeCountryCode) {
        focusCountryByCode(activeCountryCode, activeGroupId, true)
      } else if (mode === "COUNTRY") {
        enterGlobal(true)
      }
    }

    renderer.domElement.addEventListener("pointerdown", onPointerDown)
    renderer.domElement.addEventListener("pointermove", onPointerMove)
    renderer.domElement.addEventListener("pointerleave", onPointerLeave)
    renderer.domElement.addEventListener("pointerup", onPointerUp)
    renderer.domElement.addEventListener("pointercancel", onPointerCancel)
    frameEl?.addEventListener("pointermove", onFramePointerMove as EventListener)
    window.addEventListener("keydown", onKeyDown)

    const themeObserver = new MutationObserver(() => {
      const next = readTheme()
      if (next !== theme) setTheme(next)
    })
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })

    const resize = (immediateOffset = true) => {
      const w = container.clientWidth
      const h = container.clientHeight
      if (!w || !h) return
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h, false)
      updateCameraOffset(immediateOffset)
    }

    const resizeObserver = new ResizeObserver(() => resize(true))
    resizeObserver.observe(container)

    const updatePinsAndLabels = (nowSec: number) => {
      const w = container.clientWidth
      const h = container.clientHeight
      if (!w || !h) return

      const worldAnchor = new THREE.Vector3()
      const surfaceNormal = new THREE.Vector3()
      const toCam = new THREE.Vector3()
      const visibleItems: VisibleLabelItem[] = []
      const hoveredId = hoveredExternalRef.current || pointerHoveredServerId

      for (const pin of serverPins.values()) {
        const isFocusedServer = mode === "SERVER" && pin.server.id === activeServerId
        const isCountryMatch = mode === "COUNTRY" && pin.server.countryCode === activeCountryCode
        const isHovered = pin.server.id === hoveredId

        const targetScale = isFocusedServer ? 1.38 : isHovered ? 1.32 : isCountryMatch ? 1.12 : 0.96
        pin.holder.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), 0.14)

        const pulseT = (nowSec * (isFocusedServer ? 0.95 : 0.65) + pin.phase) % 1
        const pulseScale = 1 + pulseT * (isFocusedServer ? 2.6 : 1.8)
        pin.pulseRing.scale.set(pulseScale, pulseScale, 1)
        const basePulse = pin.server.connected || isFocusedServer || isHovered ? 0.72 : 0.25
        pin.pulseMat.opacity = (1 - pulseT) * basePulse

        const wantLabel = isFocusedServer || isCountryMatch
        if (!wantLabel) {
          pin.tag.style.opacity = "0"
          pin.tag.style.pointerEvents = "none"
          continue
        }

        worldAnchor.copy(pin.localAnchor)
        earthGroup.localToWorld(worldAnchor)
        surfaceNormal.copy(worldAnchor).normalize()
        toCam.copy(camera.position).sub(worldAnchor).normalize()
        const facing = surfaceNormal.dot(toCam)

        const ndc = worldAnchor.clone().project(camera)
        const px = (ndc.x * 0.5 + 0.5) * w
        const py = (-ndc.y * 0.5 + 0.5) * h

        const vis = THREE.MathUtils.smoothstep(facing, 0.06, 0.28)
        const inBounds = ndc.z < 1 && px > -40 && px < w + 40 && py > -30 && py < h + 30
        const opacity = inBounds ? vis : 0

        pin.tag.classList.toggle("is-focused", isFocusedServer)
        pin.tag.style.opacity = opacity.toFixed(3)
        pin.tag.style.pointerEvents = opacity > 0.25 ? "auto" : "none"
        if (opacity > 0.2) {
          visibleItems.push({ el: pin.tag, anchorX: px, anchorY: py, labelX: px, labelY: py, focused: isFocusedServer })
        }
      }

      relaxMapLabels(visibleItems, labelsSvg, theme)
    }

    let frame = 0
    const tick = (now: number) => {
      const delta = Math.min(0.05, clock.getDelta())
      const nowSec = now * 0.001

      if (rotationEnabled) {
        earthGroup.rotation.y += delta * 0.075
      }

      // Semantic Zoom LOD: fade in 10° fine cartographic grid as camera zooms closer
      const camDist = camera.position.length()
      const mesoFactor = THREE.MathUtils.smoothstep(22.5 - camDist, 0, 9.5)
      mesoGridMat.opacity = mesoFactor * (theme === "dark" ? 0.14 : 0.12)

      if (activeArcPulse && activeArcCurve) {
        activeArcPulse.position.copy(activeArcCurve.getPointAt((nowSec * 0.35) % 1))
      }

      // Orbital SLERP camera flight
      if (cameraTween) {
        const tw = cameraTween
        const p = Math.min(1, (now - tw.start) / tw.duration)
        const eased = easeInOutCubic(p)
        let endPos = tw.endPosition ?? GLOBAL_CAMERA_POSITION
        if (tw.local) {
          const wp = tw.local.clone().applyQuaternion(earthGroup.quaternion).normalize()
          const n = constrainPolar(wp)
          endPos = n.multiplyScalar(EARTH_RADIUS + (tw.distance ?? 12))
        }
        const startR = tw.startPosition.length()
        const endR = endPos.length()
        const startDir = tw.startPosition.clone().normalize()
        const endDir = endPos.clone().normalize()
        const q = new THREE.Quaternion().setFromUnitVectors(startDir, endDir)
        const curDir = startDir.clone().applyQuaternion(new THREE.Quaternion().slerp(q, eased)).normalize()
        const lift = Math.sin(p * Math.PI) * Math.min(4.8, startDir.angleTo(endDir) * 1.5)

        camera.position.copy(curDir.multiplyScalar(THREE.MathUtils.lerp(startR, endR, eased) + lift))
        camera.lookAt(0, 0, 0)
        controls.target.set(0, 0, 0)
        if (p >= 1) {
          cameraTween = null
          if (tw.source === "reset") globalView = null
          resumeControls()
        }
      }

      if (polarRebound && !pointerDown) {
        const rb = polarRebound
        const dt = Math.min(0.05, Math.max(0.001, (now - rb.lastTime) / 1000))
        rb.lastTime = now
        rb.vel += ((rb.targetPolar - rb.polar) * 150 - rb.vel * 18) * dt
        rb.polar += rb.vel * dt
        camera.position.setFromSpherical(new THREE.Spherical(rb.radius, rb.polar, rb.theta))
        camera.lookAt(0, 0, 0)
        if (Math.abs(rb.targetPolar - rb.polar) < 0.001 && Math.abs(rb.vel) < 0.01) polarRebound = null
      }

      updateCameraOffset(false)
      if (!cameraTween && !polarRebound) controls.update()

      renderer.render(scene, camera)
      updatePinsAndLabels(nowSec)
      frame = requestAnimationFrame(tick)
    }

    apiRef.current = {
      syncServers: nextServers => rebuildPins(nextServers),
      syncSelection: (country, serverId) => {
        if (serverId) {
          if (mode === "SERVER" && activeServerId === serverId) return
          if (focusServer(serverId, false)) return
        }
        if (country) {
          const normalized = country.trim().toUpperCase()
          if (mode === "COUNTRY" && activeCountryCode === normalized) return
          focusCountryByCode(normalized, null, false)
          return
        }
        if (mode !== "GLOBAL") enterGlobal(false)
      },
      syncCenterX: (immediate = false) => updateCameraOffset(immediate),
    }

    const { servers: initialServers, selectedCountryCode: initialCountry, selectedServerId: initialServer } =
      initialStateRef.current
    rebuildPins(initialServers)
    resize(true)
    if (initialServer) {
      focusServer(initialServer, false)
    } else if (initialCountry) {
      focusCountryByCode(initialCountry, null, false)
    }
    frame = requestAnimationFrame(tick)

    return () => {
      apiRef.current = null
      cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      themeObserver.disconnect()
      controls.removeEventListener("end", onControlsEnd)
      controls.dispose()
      renderer.domElement.removeEventListener("pointerdown", onPointerDown)
      renderer.domElement.removeEventListener("pointermove", onPointerMove)
      renderer.domElement.removeEventListener("pointerleave", onPointerLeave)
      renderer.domElement.removeEventListener("pointerup", onPointerUp)
      renderer.domElement.removeEventListener("pointercancel", onPointerCancel)
      frameEl?.removeEventListener("pointermove", onFramePointerMove as EventListener)
      window.removeEventListener("keydown", onKeyDown)
      clearCountryHighlight()
      clearServerMicroLayer()
      clearActiveSshArc()
      disposeObject3D(earthGroup)
      textures.light?.dispose()
      textures.dark?.dispose()
      renderer.dispose()
      for (const pin of serverPins.values()) pin.tag.remove()
      serverPins.clear()
      labelsSvg.innerHTML = ""
      canvasHost.replaceChildren()
    }
  }, [geo])

  useEffect(() => {
    apiRef.current?.syncServers(servers)
  }, [servers])

  useEffect(() => {
    apiRef.current?.syncSelection(selectedCountryCode, selectedServerId)
  }, [selectedCountryCode, selectedServerId])

  useEffect(() => {
    apiRef.current?.syncCenterX(false)
  }, [centerX, centerY])

  if (webglFailed) {
    return (
      <div className="console-globe console-globe-fallback" role="group" aria-label={t("orbitGlobeLabel")}>
        <p className="text-sm text-muted-foreground">{t("globeFallback")}</p>
      </div>
    )
  }

  return (
    <div ref={containerRef} className="console-globe" role="group" aria-label={t("orbitGlobeLabel")}>
      <div ref={canvasHostRef} className="console-globe-canvas-host" />
      <svg ref={labelsSvgRef} className="console-globe-labels-svg" aria-hidden="true" />
      <div ref={labelsLayerRef} className="console-globe-labels" />
      <div ref={tooltipRef} className="console-globe-tooltip" />
    </div>
  )
}
