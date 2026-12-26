// Owner: lot 4 (views3d). The hills of the Genres view (DESIGN.md section 6): all of them
// in one instanced mesh, the terraces and their contour lines computed in its shader;
// one mesh of shadows and one of record holes beside it, and the land under them.
import {
  BufferAttribute, BufferGeometry, CircleGeometry, DynamicDrawUsage, Group,
  InstancedBufferAttribute, InstancedMesh, LineBasicMaterial, LineLoop, Matrix4, Mesh,
  MeshBasicMaterial, Shape, ShapeGeometry, ShaderMaterial, Vector2, Vector3,
} from 'three'
import { coastline, hillHeight, hillRadius, terraces, topAngle } from '../lib/mapMath'
import { hillColour, labelColour, mix, paleColour, rgb } from '../lib/hillColour'

const AIR = rgb('#EEF2F0')
const SEGMENTS = 40
const SIDE = 16 // steps from the foot of a hill to the rim of its flat top

/** A dome described by angle and "ring": 0 the foot, 1 the rim of the top, 2 its middle. */
function dome() {
  const rings = [...Array.from({ length: SIDE + 1 }, (_, i) => i / SIDE), 2]
  const position = []
  const ring = []
  const index = []
  for (const r of rings) {
    for (let s = 0; s <= SEGMENTS; s++) {
      const a = (s / SEGMENTS) * Math.PI * 2
      position.push(Math.cos(a), 0, Math.sin(a))
      ring.push(r)
    }
  }
  for (let i = 0; i < rings.length - 1; i++) {
    for (let s = 0; s < SEGMENTS; s++) {
      const a = i * (SEGMENTS + 1) + s
      const b = a + SEGMENTS + 1
      index.push(a, b, a + 1, b, b + 1, a + 1)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3))
  geometry.setAttribute('ring', new BufferAttribute(new Float32Array(ring), 1))
  geometry.setIndex(index)
  return geometry
}

const HILL_VERTEX = /* glsl */ `
  attribute float ring;
  attribute vec3 iColour;
  attribute float iTerraces;
  uniform float uDistance;
  varying vec3 vColour;
  varying float vLevel;
  varying float vRing;
  varying float vTerraces;
  varying float vFog;
  void main() {
    float n = iTerraces;
    float top = (n - 1.0) / (n - 0.45);
    float angle = min(ring, 1.0) * top * 1.5707963;
    float reach = cos(angle) * (ring > 1.0 ? 2.0 - ring : 1.0);
    vec4 seen = modelViewMatrix * instanceMatrix * vec4(position.x * reach, sin(angle), position.z * reach, 1.0);
    vColour = iColour;
    vLevel = min(ring, 1.0) * top * (n - 0.45);
    vRing = ring;
    vTerraces = n;
    vFog = clamp((-seen.z / uDistance - 1.22) * 1.5, 0.0, 0.72);
    gl_Position = projectionMatrix * seen;
  }
`

const HILL_FRAGMENT = /* glsl */ `
  uniform vec3 uAir;
  varying vec3 vColour;
  varying float vLevel;
  varying float vRing;
  varying float vTerraces;
  varying float vFog;
  void main() {
    float band = floor(vLevel + 0.001);
    vec3 colour = mix(vColour, vec3(1.0), 0.18 + 0.44 * band / vTerraces);
    float step = fract(vLevel);
    float edge = min(step, 1.0 - step) / max(fwidth(vLevel), 0.0001);
    float line = vRing > 1.0001 ? 0.0 : 1.0 - smoothstep(0.35, 1.15, edge);
    colour = mix(colour, mix(vColour, vec3(0.196, 0.251, 0.243), 0.5), line * 0.6);
    gl_FragColor = vec4(mix(colour, uAir, vFog), 1.0);
  }
`

const HOLE_VERTEX = /* glsl */ `
  attribute vec3 iColour;
  varying vec2 vAt;
  varying vec3 vColour;
  void main() {
    vAt = position.xy;
    vColour = iColour;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`

// The label of a record with its hole, and a white rim.
const HOLE_FRAGMENT = /* glsl */ `
  varying vec2 vAt;
  varying vec3 vColour;
  void main() {
    float d = length(vAt);
    float soft = fwidth(d);
    vec3 colour = mix(vec3(0.082, 0.125, 0.118), vColour, smoothstep(0.2 - soft, 0.2 + soft, d));
    gl_FragColor = vec4(mix(colour, vec3(1.0), smoothstep(0.8 - soft, 0.8 + soft, d)), 1.0);
  }
`

function instances(geometry, material, count, attributes) {
  for (const [name, size] of attributes) {
    geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(count * size), size).setUsage(DynamicDrawUsage))
  }
  const mesh = new InstancedMesh(geometry, material, count)
  mesh.frustumCulled = false // the instances reach far beyond the one hill the bounds know
  return mesh
}

/** The land the hills stand on, and the shore lines around it. */
function land(genres) {
  const group = new Group()
  const shore = coastline(genres, 6)
  const fill = new Mesh(
    new ShapeGeometry(new Shape(shore.map(([x, z]) => new Vector2(x, -z)))).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ color: '#E5EBE8', depthWrite: false }),
  )
  fill.renderOrder = -2
  group.add(fill)
  for (const [margin, opacity] of [[6, 0.45], [8.4, 0.24], [11, 0.16], [14, 0.1]]) {
    const points = coastline(genres, margin).map(([x, z]) => new Vector3(x, 0, z))
    const line = new LineLoop(
      new BufferGeometry().setFromPoints(points),
      new LineBasicMaterial({ color: '#5A706A', transparent: true, opacity, depthWrite: false }),
    )
    line.renderOrder = -1
    group.add(line)
  }
  return group
}

/**
 * genres: of map.json. families: { id: hue }. Returns { group, uniforms, update(info) }.
 * info: { counts, year } where `counts` decides which hills are bright.
 */
export function createHills(genres, families) {
  const count = genres.length
  const uniforms = { uDistance: { value: 60 }, uAir: { value: new Vector3(...AIR) } }
  const hills = instances(
    dome(),
    new ShaderMaterial({ uniforms, vertexShader: HILL_VERTEX, fragmentShader: HILL_FRAGMENT }),
    count,
    [['iColour', 3], ['iTerraces', 1]],
  )
  const shadows = instances(
    new CircleGeometry(1, SEGMENTS).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ color: '#465C58', transparent: true, opacity: 0.1, depthWrite: false }),
    count,
    [],
  )
  const holes = instances(
    new CircleGeometry(1, 28),
    new ShaderMaterial({ vertexShader: HOLE_VERTEX, fragmentShader: HOLE_FRAGMENT }),
    count,
    [['iColour', 3]],
  )
  shadows.renderOrder = -1
  const matrix = new Matrix4()
  const size = new Vector3()

  genres.forEach((genre, i) => {
    const r = hillRadius(genre.size)
    matrix.makeTranslation(genre.x, 0, genre.z).scale(size.set(r, hillHeight(genre.size), r))
    hills.setMatrixAt(i, matrix)
    hills.geometry.attributes.iTerraces.array[i] = terraces(genre.size)
    matrix.makeTranslation(genre.x + r * 0.1, 0.01, genre.z + r * 0.16).scale(size.set(r * 1.04, 1, r * 1.04))
    shadows.setMatrixAt(i, matrix)
  })

  /** Full colour with a record on top where records are in stock, paler elsewhere. */
  function update({ counts, known, year }) {
    const colour = hills.geometry.attributes.iColour
    const label = holes.geometry.attributes.iColour
    let holed = 0
    genres.forEach((genre, i) => {
      const stocked = counts[genre.slug] > 0
      const later = year !== null && genre.year > year
      let base = hillColour(families[genre.family] ?? 180)
      if (known && !stocked) base = paleColour(base)
      if (later) base = mix(base, AIR, 0.75)
      colour.array.set(base, i * 3)
      if (!stocked || later) return
      const r = hillRadius(genre.size)
      const n = terraces(genre.size)
      // A flat disc, facing up, just above the top of the hill.
      matrix.makeRotationX(-Math.PI / 2).setPosition(genre.x, hillHeight(genre.size) * Math.sin(topAngle(n)) + 0.04, genre.z)
      matrix.scale(size.set(r * 0.3, r * 0.3, 1))
      holes.setMatrixAt(holed, matrix)
      label.array.set(labelColour(families[genre.family] ?? 180), holed * 3)
      holed++
    })
    holes.count = holed
    colour.needsUpdate = label.needsUpdate = true
    holes.instanceMatrix.needsUpdate = true
  }

  const group = new Group()
  group.add(land(genres), shadows, hills, holes)
  return { group, uniforms, update }
}
