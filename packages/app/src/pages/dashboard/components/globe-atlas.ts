// One uncoloured map for all themes. Visual channels store:
// - R: antialiased landmass mask
// - G: additive border stroke coverage (0.5 per stroke so shared borders stack)
// - B: under-land ocean graticule and coastal shelf halos
// The separate region atlas stays nearest-filtered at full 4K resolution so
// hover and selection fills stay crisp at maximum zoom.
export const PREVIEW_MAP_WIDTH = 2048
export const PREVIEW_MAP_HEIGHT = 1024
export const MAP_WIDTH = 4096
export const MAP_HEIGHT = 2048
export const REGION_MAP_WIDTH = 4096
export const REGION_MAP_HEIGHT = 2048

export interface MapRegion {
  id: number
  rings: readonly (readonly number[])[]
}

type AtlasKind = "visual" | "region"

function buildRegionPath(
  rings: readonly (readonly number[])[],
  scaleX: number,
  scaleY: number,
): Path2D {
  const path = new Path2D()
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += 2) {
      // dashboard-world-data stores longitude and latitude in 1/20 degrees.
      const x = (ring[i] + 3600) * scaleX
      const y = (1800 - ring[i + 1]) * scaleY
      if (i === 0) path.moveTo(x, y)
      else path.lineTo(x, y)
    }
    path.closePath()
  }
  return path
}

function drawAtlas(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  regions: MapRegion[],
  kind: AtlasKind,
  mapWidth: number,
  mapHeight: number,
) {
  const scale = mapWidth / MAP_WIDTH
  const scaleX = mapWidth / 7200
  const scaleY = mapHeight / 3600

  ctx.globalCompositeOperation = "source-over"
  ctx.globalAlpha = 1
  ctx.fillStyle = "#000"
  ctx.fillRect(0, 0, mapWidth, mapHeight)

  // Project and build each country's Path2D once instead of re-tracing vertices
  // across four separate stroke/fill passes.
  const regionPaths = new Array<Path2D>(regions.length)
  const allRegionsPath = kind === "visual" ? new Path2D() : null
  for (let i = 0; i < regions.length; i += 1) {
    const path = buildRegionPath(regions[i].rings, scaleX, scaleY)
    regionPaths[i] = path
    allRegionsPath?.addPath(path)
  }

  if (kind === "visual" && allRegionsPath) {
    // Ocean-side graticule and coastal shelf halos in B (overwritten by land below).
    ctx.lineJoin = "round"
    ctx.strokeStyle = "#0000ff"
    ctx.lineWidth = Math.max(0.55, 1 * scale)
    ctx.globalAlpha = 0.21
    ctx.beginPath()
    for (let i = 0; i <= 24; i++) {
      const x = i * mapWidth / 24
      ctx.moveTo(x, 0)
      ctx.lineTo(x, mapHeight)
    }
    for (let i = 1; i < 12; i++) {
      const y = i * mapHeight / 12
      ctx.moveTo(0, y)
      ctx.lineTo(mapWidth, y)
    }
    ctx.stroke()

    for (const [width, weight] of [[7 * scale, 0.21], [2.6 * scale, 0.48]] as const) {
      ctx.lineWidth = width
      ctx.globalAlpha = weight
      ctx.stroke(allRegionsPath)
    }
  }

  ctx.globalAlpha = 1
  if (kind === "visual") {
    ctx.fillStyle = "rgb(255, 0, 0)"
    for (let i = 0; i < regionPaths.length; i += 1) {
      ctx.fill(regionPaths[i], "evenodd")
    }
  } else {
    for (let i = 0; i < regions.length; i += 1) {
      ctx.fillStyle = `rgb(255, 0, ${regions[i].id})`
      ctx.fill(regionPaths[i], "evenodd")
    }
  }

  if (kind === "visual") {
    // Encode country borders into G without altering R or B: 0.5 per stroke so
    // single coastlines and shared borders reproduce Canvas2D alpha stacking.
    ctx.globalCompositeOperation = "lighter"
    ctx.strokeStyle = "#00ff00"
    ctx.lineWidth = Math.max(0.58, 1.15 * scale)
    ctx.lineJoin = "round"
    ctx.globalAlpha = 0.5
    for (let i = 0; i < regionPaths.length; i += 1) {
      ctx.stroke(regionPaths[i])
    }
    ctx.globalCompositeOperation = "source-over"
    ctx.globalAlpha = 1
  }
}

export function drawVisualAtlas(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  regions: MapRegion[],
  width = MAP_WIDTH,
  height = MAP_HEIGHT,
) {
  drawAtlas(ctx, regions, "visual", width, height)
}

export function drawRegionAtlas(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  regions: MapRegion[],
) {
  drawAtlas(ctx, regions, "region", REGION_MAP_WIDTH, REGION_MAP_HEIGHT)
}
