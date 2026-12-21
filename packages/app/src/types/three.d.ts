declare module "three" {
  export const SRGBColorSpace: string
  export const NoColorSpace: string
  export const NearestFilter: number
  export const LinearFilter: number
  export const DoubleSide: number

  export const MathUtils: {
    degToRad(degrees: number): number
    radToDeg(radians: number): number
    clamp(value: number, min: number, max: number): number
    lerp(x: number, y: number, t: number): number
    smoothstep(x: number, min: number, max: number): number
  }

  export class Vector2 {
    x: number
    y: number
    constructor(x?: number, y?: number)
    set(x: number, y: number): this
  }

  export class Vector3 {
    x: number
    y: number
    z: number
    constructor(x?: number, y?: number, z?: number)
    set(x: number, y: number, z: number): this
    copy(v: Vector3): this
    clone(): Vector3
    add(v: Vector3): this
    sub(v: Vector3): this
    addScaledVector(v: Vector3, s: number): this
    multiplyScalar(scalar: number): this
    normalize(): this
    length(): number
    distanceTo(v: Vector3): number
    dot(v: Vector3): number
    angleTo(v: Vector3): number
    crossVectors(a: Vector3, b: Vector3): this
    lerp(v: Vector3, alpha: number): this
    applyQuaternion(q: Quaternion): this
    project(camera: PerspectiveCamera): this
    setFromSpherical(s: Spherical): this
  }

  export class Quaternion {
    identity(): this
    constructor(x?: number, y?: number, z?: number, w?: number)
    copy(q: Quaternion): this
    clone(): Quaternion
    setFromUnitVectors(vFrom: Vector3, vTo: Vector3): this
    slerp(qb: Quaternion, t: number): this
  }

  export class Spherical {
    set(radius: number, phi: number, theta: number): this
    radius: number
    phi: number
    theta: number
    constructor(radius?: number, phi?: number, theta?: number)
    setFromVector3(v: Vector3): this
  }

  export class Object3D {
    visible: boolean
    position: Vector3
    rotation: { x: number; y: number; z: number }
    quaternion: Quaternion
    scale: Vector3
    children: Object3D[]
    renderOrder: number
    userData: Record<string, unknown>
    add(...objects: Object3D[]): this
    remove(...objects: Object3D[]): this
    traverse(callback: (object: Object3D) => void): void
    localToWorld(vector: Vector3): Vector3
    worldToLocal(vector: Vector3): Vector3
    lookAt(x: number, y: number, z: number): void
  }

  export class Group extends Object3D {}
  export class Scene extends Object3D {}

  export class PerspectiveCamera extends Object3D {
    aspect: number
    constructor(fov?: number, aspect?: number, near?: number, far?: number)
    updateProjectionMatrix(): void
    setViewOffset(
      fullWidth: number,
      fullHeight: number,
      x: number,
      y: number,
      width: number,
      height: number,
    ): void
  }

  export class WebGLRenderer {
    domElement: HTMLCanvasElement
    autoClear: boolean
    outputColorSpace: string
    constructor(parameters?: { antialias?: boolean; alpha?: boolean; powerPreference?: string })
    setClearColor(color: number, alpha?: number): void
    setPixelRatio(value: number): void
    setSize(width: number, height: number, updateStyle?: boolean): void
    setDrawingBufferSize(width: number, height: number, pixelRatio: number): void
    render(scene: Scene, camera: PerspectiveCamera): void
    dispose(): void
  }

  export class Clock {
    getDelta(): number
  }

  export interface Intersection {
    distance: number
    point: Vector3
    object: Object3D
  }

  export class Sphere {
    constructor(center?: Vector3, radius?: number)
    center: Vector3
    radius: number
  }

  export class Raycaster {
    ray: { origin: Vector3; intersectSphere(sphere: Sphere, target: Vector3): Vector3 | null }
    setFromCamera(coords: Vector2, camera: PerspectiveCamera): void
    intersectObject(object: Object3D, recursive?: boolean): Intersection[]
    intersectObjects(objects: Object3D[], recursive?: boolean): Intersection[]
  }

  export class Float32BufferAttribute {
    constructor(array: number[] | Float32Array, itemSize: number)
  }

  export class InstancedBufferAttribute {
    constructor(array: Float32Array, itemSize: number)
    needsUpdate: boolean
  }

  export class Matrix4 {
    compose(position: Vector3, quaternion: Quaternion, scale: Vector3): this
  }

  export class BufferGeometry {
    setAttribute(name: string, attribute: Float32BufferAttribute | InstancedBufferAttribute): this
    rotateX(angle: number): this
    translate(x: number, y: number, z: number): this
    setFromPoints(points: Vector3[]): this
    dispose(): void
  }

  export class SphereGeometry extends BufferGeometry {
    constructor(radius?: number, widthSegments?: number, heightSegments?: number)
  }

  export class CylinderGeometry extends BufferGeometry {
    constructor(radiusTop?: number, radiusBottom?: number, height?: number, radialSegments?: number)
  }

  export class RingGeometry extends BufferGeometry {
    constructor(innerRadius?: number, outerRadius?: number, thetaSegments?: number)
  }

  export class TubeGeometry extends BufferGeometry {
    constructor(
      path?: CatmullRomCurve3,
      tubularSegments?: number,
      radius?: number,
      radialSegments?: number,
      closed?: boolean,
    )
  }

  export class Color {
    constructor(r?: number, g?: number, b?: number)
    setHex(hex: number): this
    setRGB(r: number, g: number, b: number): this
  }

  export class Material {
    opacity: number
    dispose(): void
  }

  export class MeshBasicMaterial extends Material {
    color: Color
    constructor(parameters?: {
      color?: number
      transparent?: boolean
      opacity?: number
      side?: number
      depthWrite?: boolean
      visible?: boolean
    })
  }

  export class LineBasicMaterial extends Material {
    color: Color
    constructor(parameters?: {
      color?: number
      transparent?: boolean
      opacity?: number
      depthWrite?: boolean
    })
  }

  export class ShaderMaterial extends Material {
    constructor(parameters?: {
      vertexShader?: string
      fragmentShader?: string
      transparent?: boolean
      depthWrite?: boolean
      side?: number
      uniforms?: Record<string, { value: unknown }>
    })
  }

  export class Texture {
    image: ImageBitmap | HTMLCanvasElement
    flipY: boolean
    anisotropy: number
    minFilter: number
    magFilter: number
    generateMipmaps: boolean
    colorSpace: string
    needsUpdate: boolean
    dispose(): void
  }

  export class Mesh extends Object3D {
    geometry: BufferGeometry
    material: Material | Material[]
    constructor(geometry?: BufferGeometry, material?: Material)
  }

  export class InstancedMesh extends Mesh {
    constructor(geometry: BufferGeometry, material: Material, count: number)
    instanceMatrix: InstancedBufferAttribute
    instanceColor: InstancedBufferAttribute | null
    frustumCulled: boolean
    setMatrixAt(index: number, matrix: Matrix4): void
    setColorAt(index: number, color: Color): void
  }

  export class Line extends Object3D {
    geometry: BufferGeometry
    material: Material
    constructor(geometry?: BufferGeometry, material?: Material)
  }

  export class LineLoop extends Line {}
  export class LineSegments extends Line {}

  export class CatmullRomCurve3 {
    constructor(points?: Vector3[])
    getPointAt(u: number, target?: Vector3): Vector3
  }
}

declare module "three/addons/controls/OrbitControls.js" {
  import type { PerspectiveCamera, Vector3 } from "three"
  export class OrbitControls {
    enabled: boolean
    enableDamping: boolean
    dampingFactor: number
    rotateSpeed: number
    zoomSpeed: number
    minDistance: number
    maxDistance: number
    minPolarAngle: number
    maxPolarAngle: number
    enablePan: boolean
    target: Vector3
    constructor(object: PerspectiveCamera, domElement: HTMLElement)
    addEventListener(type: string, listener: () => void): void
    removeEventListener(type: string, listener: () => void): void
    update(): boolean
    dispose(): void
  }
}
