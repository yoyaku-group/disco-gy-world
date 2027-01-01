// Render the oblique pressing once. The browser compositor spins the label
// independently of the light, so paused or hidden records need no render loop.
import * as THREE from 'three'
import { createVinylRecordGeometry } from '#vinyl-geometry'

const fragmentShader = `
  varying vec2 disc;
  void main() {
    float r = length(disc);
    float angle = atan(disc.y, disc.x);
    float beam = abs(cos(angle - .88));
    float light = .12 * pow(beam, 6.) + .21 * pow(beam, 58.);
    float groove = .035 * cos(680. * r) + .014 * sin(313. * r);
    float cut = smoothstep(.405, .42, r) * (1. - smoothstep(.94, .96, r));
    float edge = smoothstep(.974, .986, r) * (1. - smoothstep(.986, 1., r));
    float pvc = .052 + light + cut * (.05 + groove) + edge * .19;
    gl_FragColor = vec4(vec3(.94, .98, 1.04) * pvc, 1.);
  }`

export function drawRecord(canvas, finish) {
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true })
  if (!context) return null
  let renderer, geometry, face, rim
  const release = () => {
    geometry?.dispose()
    face?.map?.dispose()
    face?.dispose()
    rim?.dispose()
    renderer?.dispose()
    renderer?.forceContextLoss()
  }
  try {
    renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true })
    geometry = createVinylRecordGeometry(THREE, { thickness: .025 })
    const scene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 10)
    camera.position.z = 4
    face = finish ? finish.material(THREE, scene, camera) : new THREE.ShaderMaterial({
      vertexShader: `varying vec2 disc;
        void main() {
          disc = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader,
    })
    rim = new THREE.MeshBasicMaterial({ color: 0x08090b })
    const disc = new THREE.Group()
    disc.add(new THREE.Mesh(geometry.faceA, face), new THREE.Mesh(geometry.rim, rim))
    // Match the projected plane used by the interactive concentric rings.
    disc.rotation.x = -Math.acos(.94)
    scene.add(disc)
    const size = Math.min(1152, Math.ceil(canvas.clientWidth * Math.min(devicePixelRatio, 2)))
    renderer.setSize(Math.max(size, 384), Math.max(size, 384), false)
    renderer.render(scene, camera)
    return release
  } catch {
    release()
    return null
  }
}
