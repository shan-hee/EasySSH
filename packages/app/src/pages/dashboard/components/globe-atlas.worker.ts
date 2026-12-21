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
  const visualCanvas = new OffscreenCanvas(MAP_WIDTH, MAP_HEIGHT)
  drawVisualAtlas(visualCanvas.getContext("2d")!, event.data)
  const regionCanvas = new OffscreenCanvas(REGION_MAP_WIDTH, REGION_MAP_HEIGHT)
  drawRegionAtlas(regionCanvas.getContext("2d")!, event.data)
  const visual = visualCanvas.transferToImageBitmap()
  const regions = regionCanvas.transferToImageBitmap()
  self.postMessage({ visual, regions }, { transfer: [visual, regions] })
}
