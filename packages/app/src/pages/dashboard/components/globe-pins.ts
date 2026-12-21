import * as THREE from "three"

const vertexShader = `
  attribute vec3 pinMotion;
  uniform bool uPulse;
  uniform float uOpacity;
  varying vec4 vColor;

  void main() {
    vec3 p = position * pinMotion.x;
    if (uPulse) p.xz *= pinMotion.y;
    vColor = vec4(instanceColor, uPulse ? pinMotion.z : uOpacity);
    gl_Position = projectionMatrix * (modelViewMatrix * (instanceMatrix * vec4(p, 1.0)));
  }
`

const fragmentShader = `
  varying vec4 vColor;

  void main() {
    gl_FragColor = vColor;
    #include <colorspace_fragment>
  }
`

export function createGlobePins(parent: THREE.Group, count: number) {
  // All four layers use the same local frame. Only these three floats per pin animate.
  const motion = new Float32Array(count * 3)
  const motionAttribute = new THREE.InstancedBufferAttribute(motion, 3)
  const colors = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3)

  function layer(geometry: THREE.BufferGeometry, opacity: number, pulse = false) {
    const transparent = pulse || opacity < 1
    const material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: { uOpacity: { value: opacity }, uPulse: { value: pulse } },
      transparent,
      depthWrite: !transparent,
      ...(geometry instanceof THREE.RingGeometry && { side: THREE.DoubleSide }),
    })
    geometry.setAttribute("pinMotion", motionAttribute)
    const mesh = new THREE.InstancedMesh(geometry, material, count)
    mesh.instanceColor = colors
    // Shader-side scaling extends the rings beyond the static instance bounds.
    mesh.frustumCulled = false
    parent.add(mesh)
    return { mesh, material, geometry }
  }

  const core = layer(new THREE.SphereGeometry(0.038, 14, 14).translate(0, 0.015, 0), 1)
  const layers = [
    core,
    layer(new THREE.CylinderGeometry(0.006, 0.012, 0.16, 8).translate(0, 0.08, 0), 0.72),
    layer(new THREE.RingGeometry(0.048, 0.064, 24).rotateX(-Math.PI / 2).translate(0, 0.008, 0), 0.82),
    layer(new THREE.RingGeometry(0.068, 0.08, 28).rotateX(-Math.PI / 2).translate(0, 0.01, 0), 1, true),
  ]
  const matrices = core.mesh.instanceMatrix
  for (const { mesh } of layers) mesh.instanceMatrix = matrices

  const up = new THREE.Vector3(0, 1, 0)
  const unit = new THREE.Vector3(1, 1, 1)
  const position = new THREE.Vector3()
  const orientation = new THREE.Quaternion()
  const matrix = new THREE.Matrix4()
  const tint = new THREE.Color()
  let pinsChanged = false
  let motionChanged = false

  return {
    setPin(index: number, normal: THREE.Vector3, surfaceRadius: number, color: number) {
      position.copy(normal).multiplyScalar(surfaceRadius)
      orientation.setFromUnitVectors(up, normal)
      core.mesh.setMatrixAt(index, matrix.compose(position, orientation, unit))
      core.mesh.setColorAt(index, tint.setHex(color))
      pinsChanged = true
    },

    updatePin(index: number, scale: number, pulseScale: number, opacity: number) {
      const offset = index * 3
      motion[offset] = scale
      motion[offset + 1] = pulseScale
      motion[offset + 2] = opacity
      motionChanged = true
    },

    flush() {
      if (pinsChanged) {
        matrices.needsUpdate = true
        colors.needsUpdate = true
        pinsChanged = false
      }
      if (motionChanged) {
        motionAttribute.needsUpdate = true
        motionChanged = false
      }
    },

    dispose() {
      for (const { mesh, geometry, material } of layers) {
        parent.remove(mesh)
        geometry.dispose()
        material.dispose()
      }
    },
  }
}
