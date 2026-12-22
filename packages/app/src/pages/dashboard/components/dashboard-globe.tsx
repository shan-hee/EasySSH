import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import * as THREE from "three"
import { OrbitControls } from "three/addons/controls/OrbitControls.js"

import { useEffectiveThemeMode } from "@/hooks/use-effective-theme-mode"
import { ensureContrast, hexToRgb, mixHexColors, rgbToHex, type RGB } from "@/lib/color-utils"
import { formatRegionName } from "@/lib/region-display"
import type { DashboardDeploymentLocation, OverviewRegionCount } from "@/lib/api/dashboard"
import {
  drawRegionAtlas,
  drawVisualAtlas,
  MAP_HEIGHT,
  MAP_WIDTH,
  PREVIEW_MAP_HEIGHT,
  PREVIEW_MAP_WIDTH,
  REGION_MAP_HEIGHT,
  REGION_MAP_WIDTH,
  type MapRegion,
} from "./globe-atlas"
import { createGlobePins } from "./globe-pins"
import {
  getActiveWorldData,
  getWorldDataVersion,
  loadSyncedWorldData,
  type WorldEntry,
} from "./globe-world-data"

const COUNTRY_GROUPS: Record<string, { display_name: string; members: string[] }> = {
  CHN: { display_name: "China", members: ["China", "Taiwan"] },
}

// The bundled boundary data uses CN-TW for Taiwan, while the API stores
// deployment locations with ISO alpha-2 codes. Keep the map's internal key
// intact and normalize only when a picked location is sent to the API.
function deploymentCountryCode(code: string | undefined) {
  const normalized = code?.trim().toUpperCase()
  if (normalized === "CN-TW") return "TW"
  return normalized && /^[A-Z]{2}$/.test(normalized) ? normalized : undefined
}

const EARTH_RADIUS = 5.84
const CAMERA_FOV = 35
const POLAR_SAFE_TILT = THREE.MathUtils.degToRad(48)
const GLOBAL_CAMERA_LATITUDE = 15
const GLOBAL_CAMERA_DISTANCE = 23.9
const GLOBAL_CAMERA_POSITION = new THREE.Vector3(
  0,
  Math.sin(THREE.MathUtils.degToRad(GLOBAL_CAMERA_LATITUDE)) * GLOBAL_CAMERA_DISTANCE,
  Math.cos(THREE.MathUtils.degToRad(GLOBAL_CAMERA_LATITUDE)) * GLOBAL_CAMERA_DISTANCE,
)

// Only micro-regions without large map polygons and countries whose overseas
// territories skew the raw polygon centroid need manual coordinates; all other
// 170+ countries derive their center directly from dashboard-world-data.
const COUNTRY_FOCUS_OVERRIDES: Record<string, { center: [number, number]; focusDist: number }> = {
  US: { center: [-98.5, 39.8], focusDist: 14.5 },
  CN: { center: [108.5, 34.0], focusDist: 14.3 },
  TW: { center: [120.96, 23.69], focusDist: 9.8 },
  DE: { center: [10.45, 51.16], focusDist: 10.8 },
  FR: { center: [2.21, 46.22], focusDist: 11.2 },
  JP: { center: [138.25, 36.2], focusDist: 10.8 },
  GB: { center: [-1.8, 53.2], focusDist: 10.6 },
  NL: { center: [5.29, 52.13], focusDist: 10.4 },
  DK: { center: [9.5, 56.26], focusDist: 10.4 },
  SG: { center: [103.82, 1.35], focusDist: 9.2 },
  HK: { center: [114.11, 22.4], focusDist: 9.2 },
  MO: { center: [113.54, 22.2], focusDist: 9.2 },
}

type ThemeMode = "light" | "dark"

interface GlobeThemePalette {
  mode: ThemeMode
  key: string
  ocean: string
  land: string
  landHover: string
  landSelected: string
  ink: string
  rimHex: number
  dayLiftHex: number
  nightTintHex: number
  macroGridHex: number
  mesoGridHex: number
  microAccentHex: number
  microSubtleHex: number
  connectedColor: string
  connectedHex: number
  disconnectedColor: string
  disconnectedHex: number
  routeFallbackHex: number
  leaderLine: string
  leaderLineFocused: string
}

function readThemeRgb(token: string, fallback: RGB): RGB {
  if (typeof document === "undefined") return fallback
  const value = getComputedStyle(document.documentElement).getPropertyValue(`--${token}`).trim()
  return hexToRgb(value) ?? fallback
}

function rgbaFromRgb(rgb: RGB, alpha: number) {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`
}

function hexStringToNumber(hex: string) {
  return Number.parseInt(hex.replace(/^#/, ""), 16)
}

function resolveGlobeThemePalette(mode: ThemeMode): GlobeThemePalette {
  const isDark = mode === "dark"
  const bgRgb = readThemeRgb("background", isDark ? [20, 20, 20] : [250, 250, 250])
  const fgRgb = readThemeRgb("foreground", isDark ? [245, 245, 245] : [30, 30, 30])
  const primaryRgb = readThemeRgb("primary", isDark ? [232, 232, 232] : [32, 46, 96])
  const positiveRgb = readThemeRgb("positive-ink", isDark ? [45, 212, 143] : [22, 163, 74])

  const bgHex = rgbToHex(bgRgb)
  const fgHex = rgbToHex(fgRgb)
  const primaryHex = rgbToHex(primaryRgb)
  const positiveHex = rgbToHex(positiveRgb)

  // Default state stays in the neutral --background / --foreground ink palette (like UI typography).
  // Hover and selected states shift the territory background fill (like row hover/selected backgrounds).
  const ocean = isDark ? mixHexColors(bgHex, fgHex, 0.045) : mixHexColors(bgHex, fgHex, 0.09)
  const land = isDark ? mixHexColors(bgHex, fgHex, 0.14) : mixHexColors(bgHex, "#ffffff", 0.88)
  const landHover = isDark ? mixHexColors(bgHex, fgHex, 0.22) : mixHexColors(land, fgHex, 0.09)
  const landSelected = isDark
    ? mixHexColors(mixHexColors(bgHex, fgHex, 0.28), primaryHex, 0.34)
    : mixHexColors(land, primaryHex, 0.22)

  const rimHexStr = isDark ? mixHexColors(bgHex, fgHex, 0.34) : mixHexColors(bgHex, fgHex, 0.26)
  const dayLiftHexStr = isDark ? mixHexColors(bgHex, fgHex, 0.34) : mixHexColors(bgHex, "#ffffff", 0.95)
  const nightTintHexStr = isDark ? mixHexColors(bgHex, "#040810", 0.4) : mixHexColors(bgHex, fgHex, 0.22)

  const accentHex = ensureContrast(primaryHex, landSelected, isDark ? 3.0 : 3.2)
  const connectedColor = ensureContrast(positiveHex, land, 3.0)
  const disconnectedColor = mixHexColors(bgHex, fgHex, isDark ? 0.68 : 0.56)
  const neutralLineHex = mixHexColors(bgHex, fgHex, isDark ? 0.56 : 0.48)

  return {
    mode,
    key: `${mode}:${bgHex}:${fgHex}:${primaryHex}:${positiveHex}`,
    ocean,
    land,
    landHover,
    landSelected,
    ink: fgHex,
    rimHex: hexStringToNumber(rimHexStr),
    dayLiftHex: hexStringToNumber(dayLiftHexStr),
    nightTintHex: hexStringToNumber(nightTintHexStr),
    macroGridHex: hexStringToNumber(neutralLineHex),
    mesoGridHex: hexStringToNumber(neutralLineHex),
    microAccentHex: hexStringToNumber(accentHex),
    microSubtleHex: hexStringToNumber(neutralLineHex),
    connectedColor,
    connectedHex: hexStringToNumber(connectedColor),
    disconnectedColor,
    disconnectedHex: hexStringToNumber(disconnectedColor),
    routeFallbackHex: hexStringToNumber(accentHex),
    leaderLine: rgbaFromRgb(fgRgb, isDark ? 0.36 : 0.28),
    leaderLineFocused: rgbaFromRgb(fgRgb, 0.72),
  }
}
type GlobeMode = "GLOBAL" | "COUNTRY" | "SERVER"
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
  mapId: number
  group: { id: string; alpha2: string; display_name: string }
  features: GeoFeature[]
  center: THREE.Vector3
  angularSpan: number
}

const PICK_BUCKET_DEGREES = 15
const PICK_BUCKET_COLUMNS = 24
const PICK_BUCKET_ROWS = 12

interface GlobeServerPoint {
  id: string
  countryCode: string
  region: string
  name: string
  host: string
  longitude: number
  latitude: number
  center: THREE.Vector3
  clusterSize: number
  first: boolean
  anyConnected: boolean
  connected: boolean
}

interface PinEntry {
  server: GlobeServerPoint
  index: number
  normal: THREE.Vector3
  destination: THREE.Vector3
  expansion: number
  scale: number
  tag: HTMLButtonElement | null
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
  startRadius: number
  endRadius: number
  direction: THREE.Vector3
  rotation: THREE.Quaternion
  lift: number
  source: "focus" | "reset"
}

interface PolarRebound {
  targetPolar: number
  vel: number
  lastTime: number
}

export interface DashboardGlobeProps {
  distribution: OverviewRegionCount[]
  routeIds: (string | null)[]
  selectedCountryCode: string | null
  selectedServerId?: string | null
  hoveredExternalRef: React.RefObject<string | null>
  centerX?: number | null
  centerY?: number | null
  deploymentLocation?: DashboardDeploymentLocation
  deploymentLocationPicking?: boolean
  onSelectCountry: (country: string | null) => void
  onSelectServer?: (serverId: string | null, countryCode?: string | null) => void
  onSelectDeploymentLocation?: (location: { latitude: number; longitude: number; country_code?: string }) => void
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

function computeSolarDirection(now = new Date()) {
  const utcHours = now.getUTCHours() + now.getUTCMinutes() / 60 + now.getUTCSeconds() / 3600
  const sunLon = (12 - utcHours) * 15
  const startOfYear = Date.UTC(now.getUTCFullYear(), 0, 0)
  const dayOfYear = (now.getTime() - startOfYear) / 86_400_000
  const sunLat = -23.44 * Math.cos(((2 * Math.PI) / 365.2422) * (dayOfYear + 10))
  return lonLatToVec3(sunLon, sunLat, 1).normalize()
}

const CARTO_VERT = `
  varying vec2 vUv;
  varying vec3 vViewNormal;
  varying vec3 vViewDir;
  varying vec3 vLocalNormal;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    vLocalNormal = normalize(normal);
    gl_Position = projectionMatrix * mvPos;
  }
`

const CARTO_FRAG = `
  precision highp float;
  uniform sampler2D uVisualMap, uRegionMap;
  uniform vec3 uOcean, uLand, uHover, uSelected, uInk;
  uniform int uSelectedId, uHoverId;
  uniform float uOceanInkScale;
  uniform float uBorderAlpha;
  uniform float uLandDotAlpha;
  uniform float uIsDark;
  uniform vec3 uRimColor;
  uniform vec3 uSunDir;
  uniform vec3 uDayLift;
  uniform vec3 uNightTint;
  varying vec2 vUv;
  varying vec3 vViewNormal;
  varying vec3 vViewDir;
  varying vec3 vLocalNormal;

  vec3 srgbToLinear(vec3 c) {
    return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
  }

  void main() {
    vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
    vec3 masks = texture2D(uVisualMap, uv).rgb;
    vec3 land = uLand;
    bool isHighlighted = false;
    if (uSelectedId > 0 || uHoverId > 0) {
      // The region atlas stays nearest-filtered, while the visual atlas can
      // use linear filtering without corrupting country IDs.
      vec3 region = texture2D(uRegionMap, uv).rgb;
      int id = int(region.b * 255.0 + 0.5);
      if (region.r > 0.5 && id > 0) {
        if (id == uSelectedId) {
          land = uSelected;
          isHighlighted = true;
        } else if (id == uHoverId) {
          land = uHover;
          isHighlighted = true;
        }
      }
    }

    // Subtle 12x12 cartographic land micro-dot texture (matched to 4096x2048 Canvas2D pattern)
    if (!isHighlighted && masks.r > 0.01) {
      vec2 texelPos = uv * vec2(4096.0, 2048.0);
      vec2 fw = max(fwidth(texelPos), vec2(0.001));
      float maxFw = max(fw.x, fw.y);
      vec2 cell = mod(texelPos, 12.0);
      vec2 aa = clamp(fw * 0.75, vec2(0.25), vec2(1.5));
      float dx = smoothstep(5.0 - aa.x, 5.0 + aa.x, cell.x) * (1.0 - smoothstep(6.35 - aa.x, 6.35 + aa.x, cell.x));
      float dy = smoothstep(5.0 - aa.y, 5.0 + aa.y, cell.y) * (1.0 - smoothstep(6.35 - aa.y, 6.35 + aa.y, cell.y));
      float dotPattern = mix(dx * dy, 0.01266, smoothstep(1.8, 5.5, maxFw));
      land = mix(land, uInk, dotPattern * uLandDotAlpha);
    }

    // Composite in sRGB exactly like Canvas2D, then decode sRGB -> linear before lighting.
    vec3 ocean = mix(uOcean, uInk, clamp(masks.b * uOceanInkScale, 0.0, 1.0));
    vec3 surface = mix(ocean, land, masks.r);
    float borderMix = masks.g > 0.001 ? 1.0 - pow(1.0 - uBorderAlpha, masks.g * 2.0) : 0.0;
    vec3 base = srgbToLinear(mix(surface, uInk, borderMix));
    vec3 n = normalize(vViewNormal);
    vec3 v = normalize(vViewDir);
    vec3 localN = normalize(vLocalNormal);

    // Real-time UTC solar shadow using a C-infinity logistic falloff (no C2 knees /
    // Mach bands like smoothstep, while keeping a clearly readable day/night contrast).
    float sunDot = dot(localN, normalize(uSunDir));
    float nightShadow = 1.0 / (1.0 + exp(5.4 * sunDot));
    float dayFactor = 1.0 - nightShadow;
    float sunPeak = pow(max(sunDot, 0.0), 1.4);

    // Subtle camera-anchored studio depth and grazing-only rim contour.
    vec3 keyDir = normalize(vec3(-0.35, 0.45, 0.82));
    float ndl = clamp(dot(n, keyDir) * 0.5 + 0.5, 0.0, 1.0);
    float ndv = clamp(dot(n, v), 0.0, 1.0);

    vec3 col;
    if (uIsDark > 0.5) {
      float studio = mix(0.95, 1.04, smoothstep(0.15, 0.95, ndl));
      float solarLight = mix(0.34, 1.68, dayFactor) + sunPeak * 0.18;
      float rim = pow(1.0 - ndv, 3.8);
      col = base * studio * solarLight;
      col = mix(col, uDayLift, dayFactor * 0.10);
      col = mix(col, uNightTint, nightShadow * 0.46);
      col = mix(col, uRimColor, rim * mix(0.16, 0.36, dayFactor));
    } else {
      float studio = mix(0.99, 1.0, smoothstep(0.15, 0.95, ndl));
      float rim = pow(1.0 - ndv, 4.8);
      col = base * studio * mix(1.0, 0.64, nightShadow);
      col = mix(col, uNightTint, nightShadow * 0.44);
      col = mix(col, uRimColor, rim * 0.14);
    }

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
    // Subtle 1-LSB screen-space dither to eliminate 8-bit gradient banding on light surfaces.
    float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
    gl_FragColor.rgb = clamp(gl_FragColor.rgb + dither, 0.0, 1.0);
  }
`

let cachedGeoVersion = -1
let cachedGeoSource: readonly WorldEntry[] | null = null
let cachedGeoModel: {
  countryEntries: Map<string, CountryEntry>
  alpha2ToGroupId: Map<string, string>
  featureBboxes: FeatureBbox[]
  countryBuckets: Map<string, FeatureBbox[]>
} | null = null

let atlasVersion = -1
let atlasSource: readonly WorldEntry[] | null = null
let atlas: GlobeAtlasStream | undefined

// Start checking for a synced local world atlas as soon as the module loads.
if (typeof window !== "undefined") {
  void loadSyncedWorldData()
}

function getGeoModel(source: readonly WorldEntry[] = getActiveWorldData()) {
  const version = getWorldDataVersion()
  if (cachedGeoModel && cachedGeoSource === source && cachedGeoVersion === version) return cachedGeoModel

  const geojson: GeoJson = {
    type: "FeatureCollection",
    features: source.map(([name, iso2, iso3, rings]) => ({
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
        mapId: countryEntries.size + 1, // zero is ocean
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

  const countryBuckets = new Map<string, FeatureBbox[]>()
  const addToBucket = (column: number, row: number, item: FeatureBbox) => {
    const key = `${column}:${row}`
    const bucket = countryBuckets.get(key)
    if (bucket) bucket.push(item)
    else countryBuckets.set(key, [item])
  }
  for (const item of featureBboxes) {
    const firstColumn = THREE.MathUtils.clamp(Math.floor((item.minLon + 180) / PICK_BUCKET_DEGREES), 0, PICK_BUCKET_COLUMNS - 1)
    const lastColumn = THREE.MathUtils.clamp(Math.floor((item.maxLon + 180) / PICK_BUCKET_DEGREES), 0, PICK_BUCKET_COLUMNS - 1)
    const firstRow = THREE.MathUtils.clamp(Math.floor((item.minLat + 90) / PICK_BUCKET_DEGREES), 0, PICK_BUCKET_ROWS - 1)
    const lastRow = THREE.MathUtils.clamp(Math.floor((item.maxLat + 90) / PICK_BUCKET_DEGREES), 0, PICK_BUCKET_ROWS - 1)
    for (let column = firstColumn; column <= lastColumn; column += 1) {
      for (let row = firstRow; row <= lastRow; row += 1) addToBucket(column, row, item)
    }
  }

  cachedGeoVersion = version
  cachedGeoSource = source
  cachedGeoModel = { countryEntries, alpha2ToGroupId, featureBboxes, countryBuckets }
  return cachedGeoModel
}

type GlobeAtlasSource = ImageBitmap | HTMLCanvasElement
type GlobeAtlasMessage =
  | { kind: "visual"; bitmap: ImageBitmap }
  | { kind: "regions"; bitmap: ImageBitmap }
interface GlobeAtlasStream {
  preview: HTMLCanvasElement
  visualReady: GlobeAtlasSource | null
  visual: Promise<GlobeAtlasSource>
  regions: Promise<GlobeAtlasSource>
}

function buildVisualAtlasOnMainThread(regions: MapRegion[], width = MAP_WIDTH, height = MAP_HEIGHT): HTMLCanvasElement {
  const visual = document.createElement("canvas")
  visual.width = width
  visual.height = height
  drawVisualAtlas(visual.getContext("2d")!, regions, width, height)
  return visual
}

function buildRegionAtlasOnMainThread(regions: MapRegion[]): HTMLCanvasElement {
  const regionMap = document.createElement("canvas")
  regionMap.width = REGION_MAP_WIDTH
  regionMap.height = REGION_MAP_HEIGHT
  drawRegionAtlas(regionMap.getContext("2d")!, regions)
  return regionMap
}

function loadGlobeAtlas(geo: ReturnType<typeof getGeoModel>, source: readonly WorldEntry[]): GlobeAtlasStream {
  const version = getWorldDataVersion()
  if (atlas && atlasSource === source && atlasVersion === version) return atlas
  atlasSource = source
  atlasVersion = version
  const regions: MapRegion[] = geo.featureBboxes.map(({ groupId }, index) => ({
    id: geo.countryEntries.get(groupId)!.mapId,
    rings: source[index][3],
  }))

  // Render an instant 1K preview (~8ms, 16x fewer pixels than 4K) so frame 1
  // already shows full continents & borders without waiting for cold Worker boot.
  const preview = buildVisualAtlasOnMainThread(regions, PREVIEW_MAP_WIDTH, PREVIEW_MAP_HEIGHT)

  let resolveVisual!: (img: GlobeAtlasSource) => void
  let resolveRegions!: (img: GlobeAtlasSource) => void
  const visualPromise = new Promise<GlobeAtlasSource>(resolve => { resolveVisual = resolve })
  const regionsPromise = new Promise<GlobeAtlasSource>(resolve => { resolveRegions = resolve })

  const stream: GlobeAtlasStream = {
    preview,
    visualReady: null,
    visual: visualPromise,
    regions: regionsPromise,
  }

  let visualDone = false
  let regionsDone = false
  let worker: Worker | null = null

  const finishVisual = (img: GlobeAtlasSource) => {
    if (visualDone) return
    visualDone = true
    stream.visualReady = img
    resolveVisual(img)
  }
  const finishRegions = (img: GlobeAtlasSource) => {
    if (regionsDone) return
    regionsDone = true
    worker?.terminate()
    worker = null
    resolveRegions(img)
  }
  const fallbackAll = () => {
    worker?.terminate()
    worker = null
    if (!visualDone) finishVisual(buildVisualAtlasOnMainThread(regions))
    if (!regionsDone) finishRegions(buildRegionAtlasOnMainThread(regions))
  }

  if (typeof OffscreenCanvas === "undefined" || typeof Worker === "undefined") {
    fallbackAll()
  } else {
    const timeout = window.setTimeout(fallbackAll, 4_000)
    try {
      worker = new Worker(new URL("./globe-atlas.worker.ts", import.meta.url), { type: "module" })
      worker.onmessage = (event: MessageEvent<GlobeAtlasMessage>) => {
        // Upload ImageBitmap directly to WebGL2 without a 32MB main-thread Canvas2D copy.
        if (event.data.kind === "visual") {
          finishVisual(event.data.bitmap)
        } else if (event.data.kind === "regions") {
          window.clearTimeout(timeout)
          finishRegions(event.data.bitmap)
        }
      }
      worker.onerror = event => {
        event.preventDefault()
        window.clearTimeout(timeout)
        fallbackAll()
      }
      worker.postMessage(regions)
    } catch {
      window.clearTimeout(timeout)
      fallbackAll()
    }
  }

  atlas = stream
  return stream
}

// Canvas colours were mixed in sRGB before lighting in linear space.
function mapColor(hex: string) {
  const [r, g, b] = hexToRgb(hex)!
  return new THREE.Vector3(r / 255, g / 255, b / 255)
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

function relaxMapLabels(
  visibleItems: VisibleLabelItem[],
  leaderNormal: SVGPathElement,
  leaderFocused: SVGPathElement,
) {
  visibleItems.sort((a, b) => a.anchorY - b.anchorY)
  const minDy = 25
  const minDx = 132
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
  let normalPaths = ""
  let focusedPaths = ""
  visibleItems.forEach(item => {
    item.el.style.transform = `translate3d(${item.labelX.toFixed(1)}px, ${item.labelY.toFixed(1)}px, 0) translate(-50%, -50%)`
    if (Math.hypot(item.labelX - item.anchorX, item.labelY - item.anchorY) > 18) {
      const seg = `M${item.anchorX.toFixed(1)} ${item.anchorY.toFixed(1)}L${item.labelX.toFixed(1)} ${(item.labelY + 10).toFixed(1)}`
      if (item.focused) focusedPaths += seg
      else normalPaths += seg
    }
  })
  leaderNormal.setAttribute("d", normalPaths)
  leaderFocused.setAttribute("d", focusedPaths)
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
    const coord = COUNTRY_FOCUS_OVERRIDES[code]?.center ?? (entry ? vec3ToLonLat(entry.center) : null)
    if (!coord) continue

    const count = region.servers.length
    const center = lonLatToVec3(coord[0], coord[1], 1)
    const anyConnected = region.servers.some(server => server.connected)
    const isMicroRegion = code === "HK" || code === "SG" || code === "MO" || (entry && entry.angularSpan < 0.04)
    const baseSpread = isMicroRegion
      ? 0.22
      : THREE.MathUtils.clamp((entry?.angularSpan ?? 0.12) * 8.5, 0.45, 2.2)

    region.servers.forEach((server, index) => {
      let lon = coord[0]
      let lat = coord[1]
      if (count > 1) {
        const angle = index * 2.39996 + 0.45
        const ring = Math.min(6, Math.sqrt(index + 1))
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
        center, clusterSize: count, first: index === 0, anyConnected,
        connected: server.connected,
      })
    })
  }
  return result
}

export function DashboardGlobe({
  distribution,
  routeIds,
  selectedCountryCode,
  selectedServerId = null,
  hoveredExternalRef,
  centerX = null,
  centerY = null,
  deploymentLocation,
  deploymentLocationPicking = false,
  onSelectCountry,
  onSelectServer,
  onSelectDeploymentLocation,
}: DashboardGlobeProps) {
  const { t, i18n } = useTranslation("dashboard")
  const { mode: themeMode, version: themeVersion } = useEffectiveThemeMode()
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasHostRef = useRef<HTMLDivElement>(null)
  const labelsSvgRef = useRef<SVGSVGElement>(null)
  const labelsLayerRef = useRef<HTMLDivElement>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const [webglFailed, setWebglFailed] = useState(false)
  const [globeReady, setGlobeReady] = useState(false)

  const geo = useMemo(() => getGeoModel(getActiveWorldData()), [])
  const servers = useMemo(() => buildServerPoints(distribution, geo), [distribution, geo])
  const themePalette = useMemo(() => {
    void themeVersion
    return resolveGlobeThemePalette(themeMode)
  }, [themeMode, themeVersion])

  const regionCounts = useMemo(() => new Map(distribution.map(item => [item.country_code.trim().toUpperCase(), item.count])), [distribution])
  const callbacksRef = useRef({
    onSelectCountry,
    onSelectServer,
    onSelectDeploymentLocation,
    t,
    language: i18n.language,
    regionCounts,
  })
  callbacksRef.current.onSelectCountry = onSelectCountry
  callbacksRef.current.onSelectServer = onSelectServer
  callbacksRef.current.onSelectDeploymentLocation = onSelectDeploymentLocation
  callbacksRef.current.t = t
  callbacksRef.current.language = i18n.language
  callbacksRef.current.regionCounts = regionCounts

  const centerXRef = useRef<number | null>(centerX)
  centerXRef.current = centerX
  const centerYRef = useRef<number | null>(centerY)
  centerYRef.current = centerY
  const deploymentLocationPickingRef = useRef(deploymentLocationPicking)
  deploymentLocationPickingRef.current = deploymentLocationPicking

  const latestRef = useRef({ servers, themePalette, routeIds, hoveredExternalRef, deploymentLocation })
  latestRef.current = { servers, themePalette, routeIds, hoveredExternalRef, deploymentLocation }

  const apiRef = useRef<{
    syncServers: (nextServers: GlobeServerPoint[]) => void
    syncSelection: (country: string | null, serverId: string | null) => void
    syncTheme: (nextPalette: GlobeThemePalette) => void
    syncDeploymentLocation: (location?: DashboardDeploymentLocation) => void
  } | null>(null)

  useEffect(() => {
    setGlobeReady(false)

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
    renderer.outputColorSpace = THREE.SRGBColorSpace
    canvasHost.replaceChildren(renderer.domElement)
    renderer.domElement.className = "console-globe-webgl"

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.05, 220)
    camera.position.copy(GLOBAL_CAMERA_POSITION)

    const earthGroup = new THREE.Group()
    earthGroup.rotation.y = THREE.MathUtils.degToRad(-25)
    scene.add(earthGroup)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = false
    controls.zoomSpeed = 0.56
    controls.minDistance = 8.4
    controls.maxDistance = 36
    controls.minPolarAngle = THREE.MathUtils.degToRad(6)
    controls.maxPolarAngle = THREE.MathUtils.degToRad(174)
    controls.enablePan = false
    controls.target.set(0, 0, 0)

    let palette: GlobeThemePalette = latestRef.current.themePalette

    const createAtlasTexture = (image: GlobeAtlasSource, kind: "visual" | "region") => {
      const texture = new THREE.Texture()
      texture.image = image
      texture.flipY = false
      texture.anisotropy = kind === "visual" ? 8 : 1
      texture.minFilter = kind === "visual" ? THREE.LinearFilter : THREE.NearestFilter
      texture.magFilter = kind === "visual" ? THREE.LinearFilter : THREE.NearestFilter
      texture.generateMipmaps = false
      texture.colorSpace = THREE.NoColorSpace
      texture.needsUpdate = true
      return texture
    }

    let currentGeo = geo
    const initialSource = getActiveWorldData()
    const initialStream = loadGlobeAtlas(currentGeo, initialSource)
    const placeholder = document.createElement("canvas")
    placeholder.width = 2
    placeholder.height = 2
    const placeholderContext = placeholder.getContext("2d")
    if (placeholderContext) {
      placeholderContext.fillStyle = "#000"
      placeholderContext.fillRect(0, 0, 2, 2)
    }
    // Start directly with the instant 1K preview (or cached 4K visual on revisit)
    // so frame 1 is immediately ready with continents & borders — no blank sphere,
    // no cold Worker wait.
    let visualTexture = createAtlasTexture(initialStream.visualReady ?? initialStream.preview, "visual")
    let regionTexture = createAtlasTexture(placeholder, "region")

    const cartoUniforms = {
      uVisualMap: { value: visualTexture },
      uRegionMap: { value: regionTexture },
      uSelectedId: { value: 0 },
      uHoverId: { value: 0 },
      uOcean: { value: mapColor(palette.ocean) },
      uLand: { value: mapColor(palette.land) },
      uHover: { value: mapColor(palette.landHover) },
      uSelected: { value: mapColor(palette.landSelected) },
      uInk: { value: mapColor(palette.ink) },
      uOceanInkScale: { value: palette.mode === "dark" ? 0.27 : 0.185 },
      uBorderAlpha: { value: palette.mode === "dark" ? 0.34 : 0.32 },
      uLandDotAlpha: { value: palette.mode === "dark" ? 0.07 : 0.045 },
      uIsDark: { value: palette.mode === "dark" ? 1.0 : 0.0 },
      uRimColor: { value: new THREE.Color().setHex(palette.rimHex) },
      uSunDir: { value: computeSolarDirection() },
      uDayLift: { value: new THREE.Color().setHex(palette.dayLiftHex) },
      uNightTint: { value: new THREE.Color().setHex(palette.nightTintHex) },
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
      color: palette.macroGridHex,
      transparent: true,
      opacity: palette.mode === "dark" ? 0.08 : 0.065,
      depthWrite: false,
    })
    const mesoGridMat = new THREE.LineBasicMaterial({
      color: palette.mesoGridHex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })
    const macroGroup = new THREE.Group()
    const mesoGroup = new THREE.Group()
    const rG = EARTH_RADIUS * 1.003
    const macroPositions: number[] = []
    const mesoPositions: number[] = []
    const appendSegments = (target: number[], points: THREE.Vector3[]) => {
      for (let i = 1; i < points.length; i += 1) {
        const start = points[i - 1]
        const end = points[i]
        target.push(start.x, start.y, start.z, end.x, end.y, end.z)
      }
    }
    for (let lat = -70; lat <= 70; lat += 10) {
      const isMacro = lat % 30 === 0
      const pts: THREE.Vector3[] = []
      for (let lon = -180; lon <= 180; lon += 3) pts.push(lonLatToVec3(lon, lat, rG))
      appendSegments(isMacro ? macroPositions : mesoPositions, pts)
    }
    for (let lon = -180; lon < 180; lon += 10) {
      const isMacro = lon % 30 === 0
      const pts: THREE.Vector3[] = []
      for (let lat = -82; lat <= 82; lat += 3) pts.push(lonLatToVec3(lon, lat, rG))
      appendSegments(isMacro ? macroPositions : mesoPositions, pts)
    }
    const macroGeometry = new THREE.BufferGeometry()
    macroGeometry.setAttribute("position", new THREE.Float32BufferAttribute(macroPositions, 3))
    const mesoGeometry = new THREE.BufferGeometry()
    mesoGeometry.setAttribute("position", new THREE.Float32BufferAttribute(mesoPositions, 3))
    macroGroup.add(new THREE.LineSegments(macroGeometry, macroGridMat))
    mesoGroup.add(new THREE.LineSegments(mesoGeometry, mesoGridMat))
    earthGroup.add(macroGroup, mesoGroup)

    const pinRadius = EARTH_RADIUS * 1.004
    const serverPins = new Map<string, PinEntry>()
    let pinBatch: ReturnType<typeof createGlobePins> | undefined
    let labelsDirty = true
    let pinsLanguage = ""

    let serverLodGroup: THREE.Group | null = null
    let deploymentOriginGroup: THREE.Group | null = null
    let activeArcGroup: THREE.Group | null = null
    const arcSegments: { pulse: THREE.Mesh; curve: THREE.CatmullRomCurve3 }[] = []
    const routeCountries = new Set<string>()
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)")

    let mode: GlobeMode = "GLOBAL"
    let activeGroupId: string | null = null
    let hoveredGroupId: string | null = null
    let activeCountryCode: string | null = null
    let activeServerId: string | null = null
    let exploringUnlistedCountry = false
    let pointerHoveredServerId: string | null = null

    let width = 0
    let height = 0
    const viewOffset = { x: 0, y: 0 }
    let cameraTween: CameraTween | null = null
    let polarRebound: PolarRebound | null = null
    let globalView: { position: THREE.Vector3 } | null = null

    const clock = new THREE.Clock()
    const pointer = new THREE.Vector2()
    const raycaster = new THREE.Raycaster()
    let pointerDown: { x: number; y: number; moved: boolean } | null = null

    const statusColor = (connected: boolean) => (connected ? palette.connectedColor : palette.disconnectedColor)

    const statusHex = (connected: boolean) => (connected ? palette.connectedHex : palette.disconnectedHex)

    const updateCameraOffset = (immediate = false) => {
      if (!width || !height) return
      const rawCx = centerXRef.current
      const rawCy = centerYRef.current
      const cx = rawCx == null || rawCx <= 0 ? width / 2 : rawCx
      const cy = rawCy == null || rawCy <= 0 ? height / 2 : rawCy
      const x = THREE.MathUtils.clamp(width / 2 - cx, -0.42 * width, 0.42 * width)
      const y = THREE.MathUtils.clamp(height / 2 - cy, -0.42 * height, 0.42 * height)
      if (!immediate && viewOffset.x === x && viewOffset.y === y) return
      const snap = immediate || Math.abs(x - viewOffset.x) + Math.abs(y - viewOffset.y) < 0.1
      viewOffset.x = snap ? x : THREE.MathUtils.lerp(viewOffset.x, x, 0.12)
      viewOffset.y = snap ? y : THREE.MathUtils.lerp(viewOffset.y, y, 0.12)
      camera.setViewOffset(width, height, viewOffset.x, viewOffset.y, width, height)
      labelsDirty = true
    }

    const syncHighlight = () => {
      const id = (group: string | null) => group ? currentGeo.countryEntries.get(group)?.mapId ?? 0 : 0
      cartoUniforms.uSelectedId.value = id(activeGroupId)
      cartoUniforms.uHoverId.value = id(hoveredGroupId)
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

      const group = new THREE.Group()
      const r = EARTH_RADIUS * 1.0065

      const centerDir = lonLatToVec3(srv.longitude, srv.latitude, 1).normalize()
      const north = new THREE.Vector3(0, 1, 0)
      const east = new THREE.Vector3().crossVectors(north, centerDir).normalize()
      const tangentNorth = new THREE.Vector3().crossVectors(centerDir, east).normalize()

      const accentHex = palette.microAccentHex
      const subtleHex = palette.microSubtleHex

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

    const clearDeploymentOrigin = () => {
      if (!deploymentOriginGroup) return
      earthGroup.remove(deploymentOriginGroup)
      disposeObject3D(deploymentOriginGroup)
      deploymentOriginGroup = null
    }

    const buildDeploymentOrigin = (location?: DashboardDeploymentLocation) => {
      clearDeploymentOrigin()
      const latitude = location?.latitude
      const longitude = location?.longitude
      if (typeof latitude !== "number" || typeof longitude !== "number" || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return
      const normal = lonLatToVec3(longitude, latitude, 1).normalize()
      const radius = EARTH_RADIUS * 1.008
      const group = new THREE.Group()
      const color = palette.microAccentHex
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(0.095, 12, 8),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, depthWrite: false }),
      )
      core.position.copy(normal).multiplyScalar(radius)
      core.renderOrder = 34
      group.add(core)
      const ringPoints: THREE.Vector3[] = []
      for (let i = 0; i <= 48; i += 1) {
        const angle = (i / 48) * Math.PI * 2
        ringPoints.push(new THREE.Vector3(Math.cos(angle) * 0.2, Math.sin(angle) * 0.2, 0))
      }
      const ring = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(ringPoints),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false }),
      )
      ring.position.copy(normal).multiplyScalar(radius)
      ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal)
      ring.renderOrder = 33
      group.add(ring)
      earthGroup.add(group)
      deploymentOriginGroup = group
    }

    const deploymentOriginPin = (location?: DashboardDeploymentLocation): PinEntry | undefined => {
      const latitude = location?.latitude
      const longitude = location?.longitude
      if (!location || typeof latitude !== "number" || typeof longitude !== "number" || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return undefined
      const destination = lonLatToVec3(longitude, latitude, 1)
      return {
        server: {
          id: "__easyssh_deployment_origin__",
          countryCode: location.country_code || "",
          region: location.region || location.city || "EasySSH",
          name: "EasySSH",
          host: "EasySSH",
          longitude,
          latitude,
          center: destination.clone(),
          clusterSize: 1,
          first: true,
          anyConnected: true,
          connected: true,
        },
        index: -1,
        normal: destination.clone(),
        destination,
        expansion: 1,
        phase: 0,
        scale: 1,
        tag: null,
      }
    }

    const clearActiveSshArc = () => {
      routeCountries.clear()
      arcSegments.length = 0
      if (activeArcGroup) {
        earthGroup.remove(activeArcGroup)
        disposeObject3D(activeArcGroup)
        activeArcGroup = null
      }
    }

    const addSegment = (group: THREE.Group, from: PinEntry, to: PinEntry, srv: GlobeServerPoint) => {
      const vStart = from.destination
      const vEnd = to.destination
      const angle = vStart.angleTo(vEnd)
      if (angle < 0.00001) return
      // Keep short hops, such as a manually corrected deployment location to a
      // Singapore host, above the globe surface. At the previous 1.006 radius
      // the segment could be hidden by the globe and the endpoint halo even
      // though the route contained both points.
      const surfaceRadius = EARTH_RADIUS * 1.014
      const apex = Math.max(
        surfaceRadius + 0.08,
        EARTH_RADIUS * (1.02 + Math.min(0.26, angle * 0.14)),
      )

      const q = new THREE.Quaternion().setFromUnitVectors(vStart, vEnd)
      const pts: THREE.Vector3[] = []
      for (let i = 0; i <= 64; i += 1) {
        const frac = i / 64
        const dir = vStart.clone().applyQuaternion(new THREE.Quaternion().slerp(q, frac)).normalize()
        pts.push(dir.multiplyScalar(surfaceRadius + Math.sin(frac * Math.PI) * (apex - surfaceRadius)))
      }

      const curve = new THREE.CatmullRomCurve3(pts)
      const colHex = srv.connected ? statusHex(true) : palette.routeFallbackHex
      const routeOpacity = srv.connected ? 0.78 : 0.46
      const glow = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 64, 0.028, 6, false),
        new THREE.MeshBasicMaterial({ color: colHex, transparent: true, opacity: routeOpacity * 0.16, depthWrite: false }),
      )
      const line = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 64, srv.connected ? 0.012 : 0.009, 6, false),
        new THREE.MeshBasicMaterial({ color: colHex, transparent: true, opacity: routeOpacity, depthWrite: false }),
      )
      // Route geometry must win over the globe surface and the pin halo when
      // two nearby points are connected.
      glow.renderOrder = 42
      line.renderOrder = 43
      const pulseDot = new THREE.Mesh(
        new THREE.SphereGeometry(0.042, 12, 12),
        new THREE.MeshBasicMaterial({ color: colHex, transparent: true, opacity: srv.connected ? 0.95 : 0.72 }),
      )

      group.add(glow, line, pulseDot)
      arcSegments.push({ pulse: pulseDot, curve })
    }

    const rebuildActiveSshArc = (srv: GlobeServerPoint | null) => {
      clearActiveSshArc()
      if (!srv) return
      const route = latestRef.current.routeIds
      if (route[route.length - 1] !== srv.id) return
      const group = new THREE.Group()
      let previous: PinEntry | undefined = deploymentOriginPin(latestRef.current.deploymentLocation)
      for (const [index, id] of route.entries()) {
        const pin = id ? serverPins.get(id) : undefined
        if (pin) {
          routeCountries.add(pin.server.countryCode)
          if (previous) addSegment(group, previous, pin, srv)
          previous = pin
        } else if (index > 0) {
          // A missing intermediate jump host breaks the route. The leading
          // null is the synthetic EasySSH origin used when no deployment
          // server is bound, so it must not discard the manual map location.
          previous = undefined
        }
      }
      earthGroup.add(group)
      activeArcGroup = group
      labelsDirty = true
    }

    const resumeControls = () => {
      controls.target.set(0, 0, 0)
      controls.enabled = true
      controls.update()
    }

    const constrainPolar = (dir: THREE.Vector3) => {
      const sph = new THREE.Spherical().setFromVector3(dir)
      sph.phi = THREE.MathUtils.clamp(sph.phi, Math.PI / 2 - POLAR_SAFE_TILT, Math.PI / 2 + POLAR_SAFE_TILT)
      return new THREE.Vector3().setFromSpherical(sph).normalize()
    }

    const flightRotation = new THREE.Quaternion()
    const reboundPosition = new THREE.Spherical()
    const startFlight = (end: THREE.Vector3, duration: number, source: CameraTween["source"]) => {
      polarRebound = null
      controls.enabled = false
      const direction = camera.position.clone().normalize()
      const target = end.clone().normalize()
      cameraTween = {
        start: performance.now(),
        duration,
        startRadius: camera.position.length(),
        endRadius: end.length(),
        direction,
        rotation: new THREE.Quaternion().setFromUnitVectors(direction, target),
        lift: Math.min(4.8, direction.angleTo(target) * 1.5),
        source,
      }
    }

    const flyToLocalVector = (localVec: THREE.Vector3, duration: number, distance: number) => {
      const world = localVec.clone().applyQuaternion(earthGroup.quaternion)
      startFlight(constrainPolar(world).multiplyScalar(EARTH_RADIUS + distance), duration, "focus")
    }

    const enterGlobal = (notify: boolean) => {
      mode = "GLOBAL"
      labelsDirty = true
      exploringUnlistedCountry = false
      activeCountryCode = null
      activeGroupId = null
      activeServerId = null
      syncHighlight()
      clearServerMicroLayer()
      clearActiveSshArc()

      const target = globalView?.position ?? camera.position.clone().normalize().multiplyScalar(GLOBAL_CAMERA_DISTANCE)
      startFlight(target, 1150, "reset")

      if (notify) {
        callbacksRef.current.onSelectServer?.(null, null)
        callbacksRef.current.onSelectCountry(null)
      }
    }

    const focusCountryByCode = (alpha2: string, explicitGroupId: string | null, notify: boolean) => {
      const normalized = alpha2.trim().toUpperCase()
      const groupId = explicitGroupId || currentGeo.alpha2ToGroupId.get(normalized) || null
      const entry = groupId ? currentGeo.countryEntries.get(groupId) : undefined
      const known = COUNTRY_FOCUS_OVERRIDES[normalized]
      if (!entry && !known) return false

      if (!globalView) globalView = { position: camera.position.clone() }

      clearServerMicroLayer()
      clearActiveSshArc()

      mode = "COUNTRY"
      labelsDirty = true
      activeGroupId = groupId
      activeCountryCode = normalized || entry?.group.alpha2 || groupId
      activeServerId = null

      syncHighlight()

      const dynamicDist =
        known?.focusDist ?? THREE.MathUtils.clamp(9.4 + (entry?.angularSpan ?? 0.14) * 10.2, 10.2, 15.2)
      const focusVec = known?.center
        ? lonLatToVec3(known.center[0], known.center[1], 1)
        : entry!.center

      flyToLocalVector(focusVec, 1250, dynamicDist)

      if (notify) {
        const listed = Boolean(activeCountryCode && callbacksRef.current.regionCounts.has(activeCountryCode))
        exploringUnlistedCountry = !listed
        callbacksRef.current.onSelectServer?.(null, activeCountryCode)
        callbacksRef.current.onSelectCountry(listed ? activeCountryCode : null)
      } else {
        exploringUnlistedCountry = false
      }
      return true
    }

    const focusServer = (serverId: string, notify: boolean) => {
      const srv = serverPins.get(serverId)?.server
      if (!srv) return false

      if (!globalView) globalView = { position: camera.position.clone() }

      const groupId = currentGeo.alpha2ToGroupId.get(srv.countryCode) || null
      mode = "SERVER"
      labelsDirty = true
      exploringUnlistedCountry = false
      activeServerId = srv.id
      activeCountryCode = srv.countryCode
      activeGroupId = groupId

      syncHighlight()
      buildServerMicroLayer(srv)
      rebuildActiveSshArc(srv)

      flyToLocalVector(lonLatToVec3(srv.longitude, srv.latitude, 1), 1150, 5.2)

      if (notify) {
        if (callbacksRef.current.regionCounts.has(srv.countryCode)) {
          callbacksRef.current.onSelectCountry(srv.countryCode)
        }
        callbacksRef.current.onSelectServer?.(srv.id, srv.countryCode)
      }
      return true
    }

    const clustered = (pin: PinEntry) => pin.server.clusterSize > 1 && pin.expansion < 0.5
    const activatePin = (pin: PinEntry) => {
      if (clustered(pin)) focusCountryByCode(pin.server.countryCode, null, true)
      else focusServer(pin.server.id, true)
    }
    const renderTagInnerHtml = (srv: GlobeServerPoint) => {
      const col = statusColor(srv.connected)
      const { routeIds } = latestRef.current
      const statusText = routeIds[0] === srv.id ? "EasySSH" :
        routeIds.includes(srv.id) && srv.id !== activeServerId ? callbacksRef.current.t("jumpHost") :
          srv.connected ? callbacksRef.current.t("statusConnected") : callbacksRef.current.t("statusDisconnected")
      return `<span class="console-globe-sig-dot" style="background:${col}"></span><span>${escapeHtml(srv.name)}</span><span class="console-globe-tag-sub">${escapeHtml(statusText)}</span>`
    }

    // Keep identity, animation phase and focused label through inventory refreshes.
    let previousRoute: (string | null)[] = []
    let hasClusters = false
    const syncPins = (nextServers: GlobeServerPoint[], force = false) => {
      hasClusters = nextServers.some(server => server.clusterSize > 1)
      const route = latestRef.current.routeIds
      const routeChanged = previousRoute.length !== route.length || route.some((id, index) => id !== previousRoute[index])
      previousRoute = route
      const resizeBatch = serverPins.size !== nextServers.length
      if (resizeBatch) {
        pinBatch?.dispose()
        pinBatch = nextServers.length ? createGlobePins(earthGroup, nextServers.length) : undefined
      }
      const languageChanged = pinsLanguage !== callbacksRef.current.language
      pinsLanguage = callbacksRef.current.language
      tooltipKey = ""
      const previous = activeServerId ? serverPins.get(activeServerId)?.server : null
      const ids = new Set(nextServers.map(s => s.id))
      for (const [id, pin] of serverPins) {
        if (ids.has(id)) continue
        pin.tag?.remove()
        serverPins.delete(id)
      }
      nextServers.forEach((srv, index) => {
        const pin = serverPins.get(srv.id)
        const moved = !pin || pin.server.longitude !== srv.longitude || pin.server.latitude !== srv.latitude
        const destination = moved ? lonLatToVec3(srv.longitude, srv.latitude, 1) : pin.destination
        const expansion = srv.clusterSize === 1 ? 1 : pin?.expansion ?? 0
        const normal = (pin?.normal ?? new THREE.Vector3()).copy(srv.center).lerp(destination, expansion).normalize()
        pinBatch!.setPin(index, normal, pinRadius, statusHex(expansion < 0.5 ? srv.anyConnected : srv.connected))
        if (pin) {
          if (pin.tag && (force || languageChanged || (routeChanged && !clustered(pin)) || pin.server.name !== srv.name ||
            pin.server.connected !== srv.connected || pin.server.clusterSize !== srv.clusterSize)) {
            pin.tag.remove()
            pin.tag = null
          }
          pin.index = index
          pin.normal = normal
          pin.expansion = expansion
          pin.destination = destination
          pin.server = srv
        } else {
          serverPins.set(srv.id, { index, normal, destination, expansion, server: srv, phase: Math.random(), scale: 1, tag: null })
        }
      })
      labelsDirty = true
      if (mode === "SERVER" && activeServerId) {
        const focused = serverPins.get(activeServerId)?.server ?? null
        if (force || !previous || !focused || previous.longitude !== focused.longitude || previous.latitude !== focused.latitude) {
          buildServerMicroLayer(focused)
        }
        rebuildActiveSshArc(focused)
      }
    }

    const setTheme = (nextPalette: GlobeThemePalette) => {
      if (nextPalette.key === palette.key) return
      palette = nextPalette
      const isDark = palette.mode === "dark"
      cartoUniforms.uOcean.value = mapColor(palette.ocean)
      cartoUniforms.uLand.value = mapColor(palette.land)
      cartoUniforms.uHover.value = mapColor(palette.landHover)
      cartoUniforms.uSelected.value = mapColor(palette.landSelected)
      cartoUniforms.uInk.value = mapColor(palette.ink)
      cartoUniforms.uOceanInkScale.value = isDark ? 0.27 : 0.185
      cartoUniforms.uBorderAlpha.value = isDark ? 0.34 : 0.32
      cartoUniforms.uLandDotAlpha.value = isDark ? 0.07 : 0.045
      cartoUniforms.uIsDark.value = isDark ? 1.0 : 0.0
      cartoUniforms.uRimColor.value.setHex(palette.rimHex)
      cartoUniforms.uDayLift.value.setHex(palette.dayLiftHex)
      cartoUniforms.uNightTint.value.setHex(palette.nightTintHex)
      macroGridMat.color.setHex(palette.macroGridHex)
      macroGridMat.opacity = isDark ? 0.08 : 0.065
      mesoGridMat.color.setHex(palette.mesoGridHex)
      buildDeploymentOrigin(latestRef.current.deploymentLocation)
      syncPins(latestRef.current.servers, true)
    }

    // Both the earth and the hit areas are spheres. Avoid intersecting each
    // triangle in the visible meshes on every pointer move.
    const globeBounds = new THREE.Sphere(new THREE.Vector3(), EARTH_RADIUS)
    const pinBounds = new THREE.Sphere()
    const globeHit = new THREE.Vector3()
    const pinHit = new THREE.Vector3()
    const pickAtClientPoint = (clientX: number, clientY: number, rect: DOMRect) => {
      if (!rect.width || !rect.height) return null
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const ray = raycaster.ray
      const point = ray.intersectSphere(globeBounds, globeHit)
      let closest = point ? point.distanceTo(ray.origin) + 0.45 : Infinity
      let server: GlobeServerPoint | undefined
      for (const pin of serverPins.values()) {
        if (clustered(pin) && !pin.server.first) continue
        pinBounds.center.copy(pin.normal).applyQuaternion(earthGroup.quaternion).multiplyScalar(pinRadius + 0.08 * pin.scale)
        pinBounds.radius = 0.22 * pin.scale
        if (!ray.intersectSphere(pinBounds, pinHit)) continue
        const distance = pinHit.distanceTo(ray.origin)
        if (distance < closest) {
          server = pin.server
          closest = distance
        }
      }
      if (server) return { type: "server" as const, server }
      if (!point) return null
      const localPt = earthGroup.worldToLocal(point)
      const [lon, lat] = vec3ToLonLat(localPt)

      const column = THREE.MathUtils.clamp(Math.floor((lon + 180) / PICK_BUCKET_DEGREES), 0, PICK_BUCKET_COLUMNS - 1)
      const row = THREE.MathUtils.clamp(Math.floor((lat + 90) / PICK_BUCKET_DEGREES), 0, PICK_BUCKET_ROWS - 1)
      const candidates = currentGeo.countryBuckets.get(`${column}:${row}`) ?? currentGeo.featureBboxes
      for (const item of candidates) {
        if (lon < item.minLon || lon > item.maxLon || lat < item.minLat || lat > item.maxLat) continue
        if (featureContainsPoint(item.feature, lon, lat)) {
          return { type: "country" as const, ...item }
        }
      }
      return { type: "ocean" as const }
    }

    const pickDeploymentLocation = (clientX: number, clientY: number, rect: DOMRect) => {
      if (!rect.width || !rect.height) return null
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const point = raycaster.ray.intersectSphere(globeBounds, globeHit)
      if (!point) return null
      const localPoint = point.clone()
      earthGroup.worldToLocal(localPoint)
      const [longitude, latitude] = vec3ToLonLat(localPoint)
      const hit = pickAtClientPoint(clientX, clientY, rect)
      const countryCode = deploymentCountryCode(hit?.type === "country"
        ? hit.iso2
        : hit?.type === "server" ? hit.server.countryCode : undefined)
      return { latitude, longitude, country_code: countryCode }
    }

    // OrbitControls applies 2π * rotateSpeed per viewport height. Match that
    // to the visible height of the tangent plane at the front of the globe.
    const dragScale = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2)) / (Math.PI * EARTH_RADIUS)
    const onControlsStart = () => {
      polarRebound = null
      controls.rotateSpeed = (camera.position.length() - EARTH_RADIUS) * dragScale
    }

    const onControlsEnd = () => {
      if (cameraTween) return
      const { phi } = reboundPosition.setFromVector3(camera.position)
      const targetPolar = THREE.MathUtils.clamp(phi, Math.PI / 2 - POLAR_SAFE_TILT, Math.PI / 2 + POLAR_SAFE_TILT)
      polarRebound = Math.abs(targetPolar - phi) > 0.001
        ? { targetPolar, vel: 0, lastTime: performance.now() }
        : null
    }
    controls.addEventListener("start", onControlsStart)
    controls.addEventListener("end", onControlsEnd)

    let pendingMove: PointerEvent | null = null
    let tooltipKey = ""

    const onPointerLeave = () => {
      pendingMove = null
      pointerHoveredServerId = null
      tooltipKey = ""
      if (hoveredGroupId !== null) {
        hoveredGroupId = null
        syncHighlight()
      }
      tooltipEl.classList.remove("is-visible")
    }

    const onPointerDown = (e: PointerEvent) => {
      pointerDown = { x: e.clientX, y: e.clientY, moved: false }
      onPointerLeave()
      renderer.domElement.style.cursor = "grabbing"
    }

    const onFramePointerMove = (e: PointerEvent) => {
      if (pointerDown) {
        const dx = e.clientX - pointerDown.x
        const dy = e.clientY - pointerDown.y
        if (dx * dx + dy * dy > 36) pointerDown.moved = true
        return
      }
      pendingMove = e
    }

    const updateHover = (e: PointerEvent) => {
      const canvas = renderer.domElement
      const rect = canvas.getBoundingClientRect()
      const mx = e.clientX - rect.left
      const my = e.clientY - rect.top
      if (deploymentLocationPickingRef.current) {
        canvas.style.cursor = "crosshair"
        tooltipEl.classList.remove("is-visible")
        return
      }
      const hit = pickAtClientPoint(e.clientX, e.clientY, rect)
      if (!hit || hit.type === "ocean") {
        canvas.style.cursor = "grab"
        onPointerLeave()
        return
      }
      const server = hit.type === "server" ? hit.server : null
      const group = hit.type === "country" ? hit.groupId : currentGeo.alpha2ToGroupId.get(hit.server.countryCode) ?? null
      pointerHoveredServerId = server?.id ?? null
      if (!cameraTween && hoveredGroupId !== group) {
        hoveredGroupId = group
        syncHighlight()
      }
      canvas.style.cursor = "pointer"
      const key = hit.type === "server" ? "s:" + hit.server.id : "c:" + hit.name
      if (key !== tooltipKey) {
        tooltipKey = key
        const { t, language, regionCounts } = callbacksRef.current
        if (hit.type === "server") {
          const s = hit.server
          const region = formatRegionName(s.countryCode, s.region, language)
          const status = s.connected ? t("statusConnected") : t("statusDisconnected")
          tooltipEl.innerHTML = clustered(serverPins.get(s.id)!)
            ? `<strong>${escapeHtml(region)}</strong><span class="console-globe-tooltip-sub">${escapeHtml(t("mapServerCount", { count: s.clusterSize }))}</span>`
            : `<strong class="console-globe-tooltip-title">${escapeHtml(s.name)}</strong><span class="console-globe-tooltip-sub">${escapeHtml(region)} · ${escapeHtml(s.host)} · ${escapeHtml(status)}</span>`
        } else {
          const count = regionCounts.get(hit.iso2) ?? 0
          const label = formatRegionName(hit.iso2, hit.name, language)
          const sub = count > 0 ? t("mapServerCount", { count }) : "0"
          tooltipEl.innerHTML = `<strong>${escapeHtml(label)}</strong><span class="console-globe-tooltip-sub">${escapeHtml(sub)}</span>`
        }
        tooltipEl.classList.add("is-visible")
      }
      tooltipEl.style.transform = `translate3d(${Math.min(mx + 14, Math.max(12, rect.width - 200))}px, ${Math.max(12, my - 14)}px, 0)`
    }

    const onPointerUp = (e: PointerEvent) => {
      renderer.domElement.style.cursor = "grab"
      const down = pointerDown
      pointerDown = null
      if (!down || down.moved) return
      if ((e.clientX - down.x) ** 2 + (e.clientY - down.y) ** 2 > 36) return

      if (deploymentLocationPickingRef.current) {
        const location = pickDeploymentLocation(e.clientX, e.clientY, renderer.domElement.getBoundingClientRect())
        if (location) callbacksRef.current.onSelectDeploymentLocation?.(location)
        return
      }

      const hit = pickAtClientPoint(e.clientX, e.clientY, renderer.domElement.getBoundingClientRect())
      if (!hit || hit.type === "ocean") {
        if (mode !== "GLOBAL") enterGlobal(true)
        return
      }
      if (hit.type === "server") {
        activatePin(serverPins.get(hit.server.id)!)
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

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return
      const target = e.target as HTMLElement | null
      if (target?.isContentEditable || target?.closest("input, textarea, [role=dialog], [role=listbox], [role=menu], [aria-expanded=true]")) return
      if (mode === "SERVER" && activeCountryCode) {
        focusCountryByCode(activeCountryCode, activeGroupId, true)
      } else if (mode === "COUNTRY") {
        enterGlobal(true)
      }
    }

    renderer.domElement.addEventListener("pointerdown", onPointerDown)
    renderer.domElement.addEventListener("pointerleave", onPointerLeave)
    renderer.domElement.addEventListener("pointerup", onPointerUp)
    renderer.domElement.addEventListener("pointercancel", onPointerCancel)
    renderer.domElement.addEventListener("pointermove", onFramePointerMove)
    window.addEventListener("keydown", onKeyDown)

    const resize = () => {
      const w = container.clientWidth
      const h = container.clientHeight
      if (!w || !h) return
      if (w === width && h === height) return
      width = w
      height = h
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setDrawingBufferSize(w, h, Math.min(window.devicePixelRatio, 2))
      updateCameraOffset(true)
    }

    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(container)

    const leaderNormal = document.createElementNS("http://www.w3.org/2000/svg", "path")
    leaderNormal.setAttribute("stroke-width", "0.75")
    leaderNormal.setAttribute("fill", "none")
    const leaderFocused = document.createElementNS("http://www.w3.org/2000/svg", "path")
    leaderFocused.setAttribute("stroke-width", "0.75")
    leaderFocused.setAttribute("fill", "none")
    labelsSvg.append(leaderNormal, leaderFocused)
    const worldAnchor = new THREE.Vector3()
    const surfaceNormal = new THREE.Vector3()
    const toCam = new THREE.Vector3()
    const visibleItems: VisibleLabelItem[] = []
    const badgePositions: number[] = []
    const markLabelsDirty = () => { labelsDirty = true }
    controls.addEventListener("change", markLabelsDirty)

    const updateLabels = () => {
      if (!labelsDirty || !width || !height) return
      labelsDirty = false
      visibleItems.length = 0
      badgePositions.length = 0
      const maxLabels = Math.max(3, Math.min(12, Math.floor(height / 44)))
      for (const pin of serverPins.values()) {
        const focused = mode === "SERVER" && pin.server.id === activeServerId
        const cluster = clustered(pin)
        const wanted = cluster ? pin.server.first : focused ||
          (mode === "COUNTRY" && pin.server.countryCode === activeCountryCode) ||
          (mode === "SERVER" && latestRef.current.routeIds.includes(pin.server.id))
        if (pin.tag && pin.tag.classList.contains("is-cluster") !== cluster) {
          pin.tag.remove()
          pin.tag = null
        }
        if (!wanted) {
          pin.tag?.remove()
          pin.tag = null
          continue
        }
        surfaceNormal.copy(pin.normal).applyQuaternion(earthGroup.quaternion)
        worldAnchor.copy(surfaceNormal).multiplyScalar(EARTH_RADIUS * 1.006 + 0.16)
        toCam.copy(camera.position).sub(worldAnchor).normalize()
        const vis = THREE.MathUtils.smoothstep(surfaceNormal.dot(toCam), 0.06, 0.28)
        const ndc = worldAnchor.project(camera)
        const px = (ndc.x * 0.5 + 0.5) * width
        const py = (-ndc.y * 0.5 + 0.5) * height
        if (vis <= 0.2 || ndc.z >= 1 || px < -40 || px > width + 40 || py < -30 || py > height + 30) {
          if (pin.tag) pin.tag.style.display = "none"
          continue
        }
        if (cluster) {
          let overlap = false
          for (let i = 0; i < badgePositions.length; i += 2) {
            if (Math.abs(px - badgePositions[i]) < 26 && Math.abs(py - badgePositions[i + 1]) < 24) {
              overlap = true
              break
            }
          }
          if (overlap) {
            if (pin.tag) pin.tag.style.display = "none"
            continue
          }
          badgePositions.push(px, py)
        } else if (!focused && visibleItems.length >= maxLabels && pin.server.id !== latestRef.current.hoveredExternalRef.current) {
          if (pin.tag) pin.tag.style.display = "none"
          continue
        }
        if (!pin.tag) {
          const tag = document.createElement("button")
          tag.type = "button"
          tag.className = cluster ? "console-globe-tag is-cluster" : "console-globe-tag"
          if (cluster) {
            tag.textContent = String(pin.server.clusterSize)
            tag.setAttribute("aria-label", callbacksRef.current.t("orbitInteractiveLocationLabel", {
              region: formatRegionName(pin.server.countryCode, pin.server.region, callbacksRef.current.language),
              count: pin.server.clusterSize,
            }))
          } else {
            tag.innerHTML = renderTagInnerHtml(pin.server)
          }
          tag.addEventListener("click", () => activatePin(pin))
          labelsLayer.appendChild(tag)
          pin.tag = tag
        }
        const el = pin.tag
        el.style.display = ""
        el.classList.toggle("is-focused", focused)
        el.style.opacity = vis.toFixed(3)
        el.style.pointerEvents = vis > 0.25 ? "auto" : "none"
        if (cluster) {
          el.classList.toggle("is-hovered", !!lastHoveredId && serverPins.get(lastHoveredId)?.server.countryCode === pin.server.countryCode)
          el.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -100%)`
          continue
        }
        visibleItems.push({ el, anchorX: px, anchorY: py, labelX: px, labelY: py, focused })
      }
      leaderNormal.setAttribute("stroke", palette.leaderLine)
      leaderFocused.setAttribute("stroke", palette.leaderLineFocused)
      relaxMapLabels(visibleItems, leaderNormal, leaderFocused)
    }

    let lastHoveredId: string | null = null
    const updatePins = (nowSec: number, delta: number) => {
      if (!pinBatch) return
      const hoveredId = latestRef.current.hoveredExternalRef.current || pointerHoveredServerId
      if (lastHoveredId !== hoveredId) {
        labelsDirty = true
        lastHoveredId = hoveredId
      }
      const hoverCountry = hoveredId ? serverPins.get(hoveredId)?.server.countryCode : null
      const ease = 1 - Math.pow(0.86, delta * 60)
      const zoomed = camera.position.length() < EARTH_RADIUS + 7
      const step = reduceMotion.matches ? 1 : delta / 0.18
      for (const pin of serverPins.values()) {
        const srv = pin.server
        const expand = srv.clusterSize === 1 || zoomed || srv.countryCode === activeCountryCode || routeCountries.has(srv.countryCode)
        const expansion = expand ? Math.min(1, pin.expansion + step) : Math.max(0, pin.expansion - step)
        if (pin.expansion !== expansion) {
          pin.expansion = expansion
          pin.normal.copy(srv.center).lerp(pin.destination, easeInOutCubic(expansion)).normalize()
          pinBatch.setPin(pin.index, pin.normal, pinRadius, statusHex(clustered(pin) ? srv.anyConnected : srv.connected))
          labelsDirty = true
        }
        if (!srv.first && !expansion) {
          pinBatch.updatePin(pin.index, 0, 0, 0)
          continue
        }
        const focused = mode === "SERVER" && pin.server.id === activeServerId
        const match = mode === "COUNTRY" && pin.server.countryCode === activeCountryCode
        const cluster = clustered(pin)
        const hovered = cluster ? srv.countryCode === hoverCountry : srv.id === hoveredId
        const target = focused ? 1.38 : hovered ? 1.32 : cluster || match ? 1.12 : 0.96
        pin.scale = THREE.MathUtils.lerp(pin.scale, target, ease)
        const pulse = (nowSec * (focused ? 0.95 : 0.65) + pin.phase) % 1
        const opacity = (cluster ? srv.anyConnected : srv.connected) || focused || hovered ? 0.72 : 0.25
        pinBatch.updatePin(pin.index, pin.scale * (srv.first ? 1 : expansion), 1 + pulse * (focused ? 2.6 : 1.8), (1 - pulse) * opacity)
      }
      pinBatch.flush()
    }

    let frame = 0
    let disposed = false
    let atlasLoaded = true
    let globePresented = false
    let lastSolarUpdate = performance.now()
    const tick = (now: number) => {
      const delta = Math.min(0.05, clock.getDelta())
      const nowSec = now * 0.001

      if (now - lastSolarUpdate > 60_000) {
        cartoUniforms.uSunDir.value.copy(computeSolarDirection())
        lastSolarUpdate = now
      }

      if (mode === "GLOBAL" && !pointerDown && !cameraTween && !polarRebound && !reduceMotion.matches) {
        earthGroup.rotation.y += delta * 0.075
        if (hasClusters) labelsDirty = true
      }

      // Semantic Zoom LOD: fade in 10° fine cartographic grid as camera zooms closer
      const camDist = camera.position.length()
      const mesoFactor = THREE.MathUtils.smoothstep(22.5 - camDist, 0, 9.5)
      mesoGroup.visible = mesoFactor > 0
      mesoGridMat.opacity = mesoFactor * (palette.mode === "dark" ? 0.14 : 0.12)

      if (arcSegments.length) {
        const phase = (nowSec * 0.55) % arcSegments.length
        for (let i = 0; i < arcSegments.length; i++) {
          const { pulse, curve } = arcSegments[i]
          pulse.visible = !reduceMotion.matches && Math.floor(phase) === i
          if (pulse.visible) curve.getPointAt(phase - i, pulse.position)
        }
      }

      // Orbital SLERP camera flight
      if (cameraTween) {
        const tw = cameraTween
        const p = THREE.MathUtils.clamp((now - tw.start) / tw.duration, 0, 1)
        const eased = easeInOutCubic(p)
        const radius = THREE.MathUtils.lerp(tw.startRadius, tw.endRadius, eased) + Math.sin(p * Math.PI) * tw.lift
        flightRotation.identity().slerp(tw.rotation, eased)
        camera.position.copy(tw.direction).applyQuaternion(flightRotation).multiplyScalar(radius)
        labelsDirty = true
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
        // Correct only latitude. Never restore an earlier longitude or zoom.
        const current = reboundPosition.setFromVector3(camera.position)
        const dt = Math.min(0.05, Math.max(0.001, (now - rb.lastTime) / 1000))
        rb.lastTime = now
        rb.vel += ((rb.targetPolar - current.phi) * 150 - rb.vel * 18) * dt
        current.phi += rb.vel * dt
        if (Math.abs(rb.targetPolar - current.phi) < 0.001 && Math.abs(rb.vel) < 0.01) {
          current.phi = rb.targetPolar
          polarRebound = null
        }
        camera.position.setFromSpherical(current)
        labelsDirty = true
        camera.lookAt(0, 0, 0)
      }

      updateCameraOffset(!globePresented)
      updatePins(nowSec, delta)
      renderer.render(scene, camera)
      // Wait for the first real 4K atlas upload before fading the canvas in,
      // avoiding a visible flash from the blank 2x2 placeholder sphere.
      // loadGlobeAtlas has a built-in main-thread timeout fallback so it always resolves.
      if (atlasLoaded && !globePresented) {
        globePresented = true
        setGlobeReady(true)
      }
      if (pendingMove) {
        const move = pendingMove
        pendingMove = null
        updateHover(move)
      }
      updateLabels()
      frame = requestAnimationFrame(tick)
    }

    apiRef.current = {
      syncServers: nextServers => syncPins(nextServers),
      syncSelection: (country, serverId) => {
        if (serverId) {
          exploringUnlistedCountry = false
          if (mode === "SERVER" && activeServerId === serverId) return
          if (focusServer(serverId, false)) return
        }
        if (country) {
          exploringUnlistedCountry = false
          const normalized = country.trim().toUpperCase()
          if (mode === "COUNTRY" && activeCountryCode === normalized) return
          if (focusCountryByCode(normalized, null, false)) return
        }
        if (exploringUnlistedCountry) return
        if (mode !== "GLOBAL") enterGlobal(false)
      },
      syncTheme: nextPalette => setTheme(nextPalette),
      syncDeploymentLocation: location => {
        buildDeploymentOrigin(location)
        if (mode === "SERVER" && activeServerId) rebuildActiveSshArc(serverPins.get(activeServerId)?.server ?? null)
      },
    }

    let visualGeneration = 0
    const applyVisualAtlas = (image: GlobeAtlasSource, generation: number) => {
      if (disposed || generation < visualGeneration) return
      visualGeneration = generation
      // WebGL2 allocates immutable texStorage2D on first upload (2x2 placeholder),
      // so swap in a fresh texture instead of mutating texture.image in place.
      const nextVisual = createAtlasTexture(image, "visual")
      cartoUniforms.uVisualMap.value = nextVisual
      visualTexture.dispose()
      visualTexture = nextVisual
      atlasLoaded = true
    }

    const applyRegionAtlas = (image: GlobeAtlasSource) => {
      if (disposed) return
      const nextRegion = createAtlasTexture(image, "region")
      cartoUniforms.uRegionMap.value = nextRegion
      regionTexture.dispose()
      regionTexture = nextRegion
      syncHighlight()
    }

    let atlasRevision = 0
    const mountAtlas = (stream: GlobeAtlasStream, skipPreview = false) => {
      const baseGen = (atlasRevision += 2)
      if (!skipPreview) {
        applyVisualAtlas(stream.visualReady ?? stream.preview, baseGen - 1)
      }
      if (!stream.visualReady) {
        void stream.visual.then(img => applyVisualAtlas(img, baseGen))
      }
      void stream.regions.then(applyRegionAtlas)
    }

    resize()
    buildDeploymentOrigin(latestRef.current.deploymentLocation)
    frame = requestAnimationFrame(tick)

    // Frame 1 already has initialStream.preview (or cached 4K) bound to visualTexture,
    // so attach the background 4K visual + region upgrades without re-uploading preview.
    mountAtlas(initialStream, true)
    void loadSyncedWorldData().then(synced => {
      if (disposed || !synced || synced === initialSource) return
      currentGeo = getGeoModel(synced)
      mountAtlas(loadGlobeAtlas(currentGeo, synced))
    })

    return () => {
      disposed = true
      apiRef.current = null
      cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      controls.removeEventListener("start", onControlsStart)
      controls.removeEventListener("end", onControlsEnd)
      controls.removeEventListener("change", markLabelsDirty)
      controls.dispose()
      renderer.domElement.removeEventListener("pointerdown", onPointerDown)
      renderer.domElement.removeEventListener("pointerleave", onPointerLeave)
      renderer.domElement.removeEventListener("pointerup", onPointerUp)
      renderer.domElement.removeEventListener("pointercancel", onPointerCancel)
      renderer.domElement.removeEventListener("pointermove", onFramePointerMove)
      window.removeEventListener("keydown", onKeyDown)
      clearServerMicroLayer()
      clearDeploymentOrigin()
      clearActiveSshArc()
      pinBatch?.dispose()
      disposeObject3D(earthGroup)
      visualTexture.dispose()
      regionTexture.dispose()
      renderer.dispose()
      for (const pin of serverPins.values()) pin.tag?.remove()
      serverPins.clear()
      leaderNormal.remove()
      leaderFocused.remove()
      canvasHost.replaceChildren()
    }
  }, [geo])

  useEffect(() => {
    apiRef.current?.syncServers(servers)
  }, [servers, routeIds, i18n.language])

  useEffect(() => {
    apiRef.current?.syncSelection(selectedCountryCode, selectedServerId)
  }, [selectedCountryCode, selectedServerId, servers])

  useEffect(() => {
    apiRef.current?.syncTheme(themePalette)
  }, [themePalette])

  useEffect(() => {
    apiRef.current?.syncDeploymentLocation(deploymentLocation)
  }, [deploymentLocation])

  if (webglFailed) {
    return (
      <div className="console-globe console-globe-fallback" role="group" aria-label={t("orbitGlobeLabel")}>
        <p className="text-sm text-muted-foreground">{t("globeFallback")}</p>
      </div>
    )
  }

  return (
    <div
      ref={containerRef}
      className="console-globe"
      data-ready={globeReady ? "true" : "false"}
      data-picking={deploymentLocationPicking ? "true" : undefined}
      role="group"
      aria-label={t("orbitGlobeLabel")}
    >
      <div className="console-globe-loading" aria-hidden="true" />
      <div ref={canvasHostRef} className="console-globe-canvas-host" />
      <svg ref={labelsSvgRef} className="console-globe-labels-svg" aria-hidden="true" />
      <div ref={labelsLayerRef} className="console-globe-labels" />
      <div ref={tooltipRef} className="console-globe-tooltip" />
    </div>
  )
}
