// Owner: lot 4 (views3d). The land and the borders of the Earth as two meshes: sharp at
// every zoom, two draw calls, and no picture of tens of megabytes in graphics memory.
import { ShapeUtils, Vector2 } from 'three'
import { unit } from './mapMath'

/** Longest side of a triangle or a line, in degrees: longer ones are cut, to follow the globe. */
export const STEP = 5

const long = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) > STEP
const middle = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]

/**
 * Cuts a triangle of [lng, lat] points until no side is longer than STEP. A side is cut
 * or not by its own length alone, so two triangles that share it stay joined.
 */
export function cut(triangle, out) {
  const [a, b, c] = triangle
  const [ab, bc, ca] = [long(a, b), long(b, c), long(c, a)]
  const cuts = ab + bc + ca
  if (!cuts) {
    out.push(a, b, c)
    return out
  }
  if (cuts === 3) {
    const [d, e, f] = [middle(a, b), middle(b, c), middle(c, a)]
    for (const part of [[a, d, f], [d, b, e], [f, e, c], [d, e, f]]) cut(part, out)
    return out
  }
  // Turn the triangle so that a-b is cut, and b-c too when two sides are.
  const turned = cuts === 1 ? (ab ? [a, b, c] : bc ? [b, c, a] : [c, a, b]) : (!ca ? [a, b, c] : !ab ? [b, c, a] : [c, a, b])
  const [p, q, r] = turned
  const d = middle(p, q)
  if (cuts === 1) {
    cut([p, d, r], out)
    cut([d, q, r], out)
    return out
  }
  const e = middle(q, r)
  cut([d, q, e], out)
  cut([p, d, e], out)
  cut([p, e, r], out)
  return out
}

/** A vertex of a globe of radius `radius` for each [lng, lat] point. */
export function toSphere(points, radius) {
  const array = new Float32Array(points.length * 3)
  points.forEach(([lng, lat], i) => array.set(unit(lat, lng).map((v) => v * radius), i * 3))
  return array
}

/**
 * A ring that crosses the edge of the map (Russia, Fiji) with its longitudes running on
 * past 180 instead of jumping to the other side. A ring around the South Pole
 * (Antarctica) is closed along the pole.
 */
export function unwrap(ring) {
  const out = [ring[0]]
  for (let i = 1; i < ring.length; i++) {
    const [x, y] = ring[i]
    const from = out[i - 1][0]
    out.push([x + Math.round((from - x) / 360) * 360, y])
  }
  const [start, end] = [out[0], out.at(-1)]
  if (Math.abs(end[0] - start[0]) > 180) out.push([end[0], -90], [start[0], -90], start)
  return out
}

/** A hole on the same side of the edge as the outline around it. */
function beside(hole, outline) {
  const lngs = outline.map((p) => p[0])
  const [low, high] = [Math.min(...lngs), Math.max(...lngs)]
  const shift = hole[0][0] < low - 1 ? 360 : hole[0][0] > high + 1 ? -360 : 0
  return shift ? hole.map(([x, y]) => [x + shift, y]) : hole
}

/** polygons: GeoJSON MultiPolygon coordinates. Returns the corners of the triangles. */
export function triangles(polygons) {
  const out = []
  for (const rings of polygons) {
    const first = unwrap(rings[0])
    const [outline, ...holes] = [first, ...rings.slice(1).map((hole) => beside(unwrap(hole), first))]
      .map((ring) => ring.slice(0, -1).map(([x, y]) => new Vector2(x, y)))
    if (outline.length < 3) continue
    const faces = ShapeUtils.triangulateShape(outline, holes)
    const all = [outline, ...holes].flat()
    for (const face of faces) cut(face.map((i) => [all[i].x, all[i].y]), out)
  }
  return out
}

/** lines: GeoJSON MultiLineString coordinates. Returns pairs of points, in short steps. */
export function segments(lines) {
  const out = []
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]]
      // A step across the edge of the map is not a border.
      if (Math.abs(b[0] - a[0]) > 180) continue
      const parts = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / STEP))
      for (let k = 0; k < parts; k++) {
        out.push(
          [a[0] + ((b[0] - a[0]) * k) / parts, a[1] + ((b[1] - a[1]) * k) / parts],
          [a[0] + ((b[0] - a[0]) * (k + 1)) / parts, a[1] + ((b[1] - a[1]) * (k + 1)) / parts],
        )
      }
    }
  }
  return out
}

/** A band `width` degrees to each side of the pairs of points, as triangles. */
export function band(pairs, width) {
  const out = []
  for (let i = 0; i < pairs.length; i += 2) {
    const [a, b] = [pairs[i], pairs[i + 1]]
    // A degree of longitude is shorter away from the equator.
    const squeeze = Math.max(0.2, Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180))
    const [dx, dy] = [(b[0] - a[0]) * squeeze, b[1] - a[1]]
    const length = Math.hypot(dx, dy)
    if (!length) continue
    const [nx, ny] = [(-dy / length) * width / squeeze, (dx / length) * width]
    const [ex, ey] = [(dx / length) * width / squeeze, (dy / length) * width]
    // Lengthened at both ends, so that two steps of a coast leave no gap between them.
    const p = [a[0] - ex, a[1] - ey]
    const q = [b[0] + ex, b[1] + ey]
    const corners = [[p[0] + nx, p[1] + ny], [p[0] - nx, p[1] - ny], [q[0] + nx, q[1] + ny], [q[0] - nx, q[1] - ny]]
    for (const k of [0, 1, 2, 1, 3, 2]) out.push(corners[k])
  }
  return out
}
