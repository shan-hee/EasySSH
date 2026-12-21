// One uncoloured map for all themes. Visual channels store:
// - R: antialiased landmass mask
// - G: additive border stroke coverage (0.5 per stroke so shared borders stack)
// - B: under-land ocean graticule and coastal shelf halos
// The separate region atlas stays nearest-filtered at full 4K resolution so
// hover and selection fills stay crisp at maximum zoom.
export const MAP_WIDTH = 4096
export const MAP_HEIGHT = 2048
export const REGION_MAP_WIDTH = 4096
export const REGION_MAP_HEIGHT = 2048

export interface MapRegion {
  id: number
  rings: readonly (readonly number[])[]
}

type AtlasKind = "visual" | "region"

function drawAtlas(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  regions: MapRegion[],
  kind: AtlasKind,
) {
  const mapWidth = kind === "visual" ? MAP_WIDTH : REGION_MAP_WIDTH
  const mapHeight = kind === "visual" ? MAP_HEIGHT : REGION_MAP_HEIGHT
  const traceRegion = (rings: readonly (readonly number[])[]) => {
    ctx.beginPath()
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i += 2) {
        // dashboard-world-data stores longitude and latitude in 1/20 degrees.
        const x = (ring[i] + 3600) * mapWidth / 7200
        const y = (1800 - ring[i + 1]) * mapHeight / 3600
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.closePath()
    }
  }

  ctx.globalCompositeOperation = "source-over"
  ctx.globalAlpha = 1
  ctx.fillStyle = "#000"
  ctx.fillRect(0, 0, mapWidth, mapHeight)

  if (kind === "visual") {
    // Ocean-side graticule and coastal shelf halos in B (overwritten by land below).
    ctx.lineJoin = "round"
    ctx.strokeStyle = "#0000ff"
    ctx.lineWidth = 1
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

    for (const [width, weight] of [[7, 0.21], [2.6, 0.48]] as const) {
      ctx.lineWidth = width
      ctx.globalAlpha = weight
      for (const { rings } of regions) {
        traceRegion(rings)
        ctx.stroke()
      }
    }
  }

  ctx.globalAlpha = 1
  for (const { id, rings } of regions) {
    ctx.fillStyle = kind === "visual" ? "rgb(255, 0, 0)" : `rgb(255, 0, ${id})`
    traceRegion(rings)
    ctx.fill("evenodd")
  }

  if (kind === "visual") {
    // Encode country borders into G without altering R or B: 0.5 per stroke so
    // single coastlines and shared borders reproduce Canvas2D alpha stacking.
    ctx.globalCompositeOperation = "lighter"
    ctx.strokeStyle = "#00ff00"
    ctx.lineWidth = 1.15
    ctx.lineJoin = "round"
    ctx.globalAlpha = 0.5
    for (const { rings } of regions) {
      traceRegion(rings)
      ctx.stroke()
    }
    ctx.globalCompositeOperation = "source-over"
    ctx.globalAlpha = 1
  }
}

export function drawVisualAtlas(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  regions: MapRegion[],
) {
  drawAtlas(ctx, regions, "visual")
}

export function drawRegionAtlas(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  regions: MapRegion[],
) {
  drawAtlas(ctx, regions, "region")
}
