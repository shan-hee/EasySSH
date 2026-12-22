import {
  drawRegionAtlas,
  drawVisualAtlas,
  MAP_HEIGHT,
  MAP_WIDTH,
  REGION_MAP_HEIGHT,
  REGION_MAP_WIDTH,
  type MapRegion,
} from "./globe-atlas"

self.onmessage = (event: MessageEvent<MapRegion[]>) => {
  // The main thread paints an instant 1K preview for frame 1, so the worker
  // only renders the full 4K visual and region atlases off the main thread.
  const visualCanvas = new OffscreenCanvas(MAP_WIDTH, MAP_HEIGHT)
  drawVisualAtlas(visualCanvas.getContext("2d")!, event.data, MAP_WIDTH, MAP_HEIGHT)
  const visual = visualCanvas.transferToImageBitmap()
  self.postMessage({ kind: "visual", bitmap: visual }, { transfer: [visual] })

  const regionCanvas = new OffscreenCanvas(REGION_MAP_WIDTH, REGION_MAP_HEIGHT)
  drawRegionAtlas(regionCanvas.getContext("2d")!, event.data)
  const regions = regionCanvas.transferToImageBitmap()
  self.postMessage({ kind: "regions", bitmap: regions }, { transfer: [regions] })
}
