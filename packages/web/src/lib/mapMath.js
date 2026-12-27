// Geometry of the three maps, without any 3D library:
// cameras, projections, where a tap falls. The renderers use the same numbers.

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const RAD = Math.PI / 180

// ---- hills ----

export const hillRadius = (size) => 1.25 + 0.24 * size
export const hillHeight = (size) => 0.5 + 0.3 * size
export const terraces = (size) => clamp(size + 2, 3, 7)
/** Angle of the flat top of a hill of `n` terraces, on its quarter ellipse. */
export const topAngle = (n) => ((n - 1) / (n - 0.45)) * (Math.PI / 2)

// ---- the flat world, seen from above at a tilt ----

/** Focal length in CSS pixels: at distance d, one unit of the map is FOCAL / d pixels. */
export const FOCAL = 900
export const NEAREST = 26
/** Closest two hills of the map (contract, section 5). */
const HILL_GAP = 6
export const TAP = 44

/** Screen position of a point of the map, or null behind the camera. */
export function projectMap(cam, focus, x, y, z) {
  const sp = Math.sin(cam.p * RAD)
  const cp = Math.cos(cam.p * RAD)
  const dx = x - cam.x
  const dy = y - cam.d * sp
  const dz = z - cam.z - cam.d * cp
  const depth = -dy * sp - dz * cp
  if (depth < 4) return null
  const k = FOCAL / depth
  return { x: focus.x + dx * k, y: focus.y - (dy * cp - dz * sp) * k, k, depth }
}

export const panMap = (cam, dx, dy) => ({
  ...cam,
  x: cam.x - (dx * cam.d) / FOCAL,
  z: cam.z - (dy * cam.d) / (FOCAL * Math.sin(cam.p * RAD)),
})

/** Too far to read the places: only the names of the families show. */
export const familyMode = (d) => (FOCAL / d) * HILL_GAP < TAP

export function boundsOf(genres) {
  const xs = genres.map((g) => g.x)
  const zs = genres.map((g) => g.z)
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...zs), bottom: Math.max(...zs) }
}

/** Distance from which the whole map is in view: the far end of zooming out. */
export function farthest(bounds, width, height) {
  const wide = (bounds.right - bounds.left + 10) / Math.max(width, 200)
  const high = ((bounds.bottom - bounds.top + 10) * 0.8) / Math.max(height, 200)
  return clamp(FOCAL * Math.max(wide, high) * 1.1, FOCAL * HILL_GAP / TAP + 8, 700)
}

/** The coast around all hills: a closed line of [x, z], `margin` units beyond them. */
export function coastline(genres, margin, steps = 96) {
  const { left, right, top, bottom } = boundsOf(genres)
  const cx = (left + right) / 2
  const cz = (top + bottom) / 2
  return Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * Math.PI * 2
    const ux = Math.cos(a)
    const uz = Math.sin(a)
    const reach = Math.max(...genres.map((g) => (g.x - cx) * ux + (g.z - cz) * uz))
    const r = reach + margin + Math.sin(a * 5) * 1.6 + Math.sin(a * 9 + 1) * 0.9
    return [cx + ux * r, cz + uz * r]
  })
}

// ---- globes: the Earth of the cities and the planet of the genres ----

export const RADIUS = 100
export const GLOBE_FOV = 30

export const unit = (lat, lng) => [
  Math.cos(lat * RAD) * Math.sin(lng * RAD),
  Math.sin(lat * RAD),
  Math.cos(lat * RAD) * Math.cos(lng * RAD),
]

export const wrapLng = (lng) => ((((lng + 180) % 360) + 360) % 360) - 180

/** Where the camera of a globe stands, so that the globe is `r` pixels in radius. */
export function globeCamera(state, height) {
  const focal = height / 2 / Math.tan((GLOBE_FOV / 2) * RAD)
  return { focal, distance: RADIUS * Math.sqrt(1 + (focal / state.r) ** 2) }
}

/** Screen position of a point of a globe. `front`: on the side that is seen. */
export function projectGlobe(state, focus, height, lat, lng, lift = 1) {
  const { focal, distance } = globeCamera(state, height)
  const v = unit(lat, lng - state.lng)
  const a = state.lat * RAD
  const y = v[1] * Math.cos(a) - v[2] * Math.sin(a)
  const z = v[2] * Math.cos(a) + v[1] * Math.sin(a)
  const k = (focal * RADIUS * lift) / (distance - RADIUS * lift * z)
  return { x: focus.x + v[0] * k, y: focus.y - y * k, z, front: z > RADIUS / distance + 0.03 }
}

/** The point of a globe under a point of the screen, or null beside the globe. */
export function globeAt(state, focus, height, sx, sy) {
  const { focal, distance } = globeCamera(state, height)
  const a = (sx - focus.x) / focal
  const b = (focus.y - sy) / focal
  const m = a * a + b * b + 1
  const root = distance * distance - m * (distance * distance - RADIUS * RADIUS)
  if (root < 0) return null
  const t = (distance - Math.sqrt(root)) / m
  const [x, y, z] = [(a * t) / RADIUS, (b * t) / RADIUS, (distance - t) / RADIUS]
  const turn = state.lat * RAD
  const north = clamp(y * Math.cos(turn) + z * Math.sin(turn), -1, 1)
  const out = z * Math.cos(turn) - y * Math.sin(turn)
  return { lat: Math.asin(north) / RAD, lng: wrapLng(state.lng + Math.atan2(x, out) / RAD) }
}

export const panGlobe = (state, dx, dy) => ({
  ...state,
  lng: wrapLng(state.lng - (dx * 57.3) / state.r),
  lat: clamp(state.lat + (dy * 57.3) / state.r, -80, 80),
})

/** Angle between two places of a globe, in degrees. */
export function angle(a, b) {
  const [p, q] = [unit(a.lat, a.lng), unit(b.lat, b.lng)]
  return Math.acos(clamp(p[0] * q[0] + p[1] * q[1] + p[2] * q[2], -1, 1)) / RAD
}

/** A route between two cities: points of the great circle, raised in the middle. */
export function arc(from, to, steps = 48) {
  const [a, z] = [unit(from.lat, from.lng), unit(to.lat, to.lng)]
  const w = angle(from, to) * RAD || 1e-6
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps
    const p = Math.sin((1 - t) * w) / Math.sin(w)
    const q = Math.sin(t * w) / Math.sin(w)
    const v = [0, 1, 2].map((k) => a[k] * p + z[k] * q)
    return { lat: Math.asin(clamp(v[1], -1, 1)) / RAD, lng: Math.atan2(v[0], v[2]) / RAD, lift: 1 + 0.1 * Math.sin(Math.PI * t) }
  })
}

/** Each genre on the planet: the map turned a quarter and wrapped with equal areas. */
export function planetPlaces(genres) {
  const x = Math.max(1, ...genres.map((g) => Math.abs(g.x)))
  const z = Math.max(1, ...genres.map((g) => Math.abs(g.z)))
  return new Map(genres.map((g) => [g.slug, {
    lat: Math.asin((Math.sin(68 * RAD) * g.x) / x) / RAD,
    lng: (165 * g.z) / z,
  }]))
}

/** How far the land of a genre reaches, in degrees. */
export const landLimit = (count) => 2.4 / Math.sqrt(Math.max(count, 1)) / RAD

/** The genre whose land is at a place of the planet, or null at sea. */
export function landAt(places, at, limit) {
  let best = null
  let gap = limit
  for (const [slug, place] of places) {
    const d = angle(place, at)
    if (d < gap) [best, gap] = [slug, d]
  }
  return best
}

// ---- which city is named first ----

// Where a visitor looks first, however few routes the data has for them.
const LANDMARKS = ['london', 'berlin', 'paris', 'amsterdam', 'new_york', 'detroit', 'chicago']

/** { city id: weight }: the landmarks, then the routes that start or end there (they count
 *  twice) and its sounds. */
export function cityWeights(cities, routes) {
  const ways = new Map()
  for (const { from, to } of routes) {
    for (const id of [from, to]) ways.set(id, (ways.get(id) ?? 0) + 1)
  }
  return new Map(cities.map((c) => [c.id,
    (LANDMARKS.includes(c.id) ? 100 : 0) + 2 * (ways.get(c.id) ?? 0) + c.genres.length]))
}

/** Where the name of a city may stand: under its dot, beside it, above it, then at its corners. */
export const citySpots = ({ x, y }) => [
  [x, y + 16], [x + 4, y, 1], [x - 4, y, -1], [x, y - 16],
  ...[[1, -1], [1, 1], [-1, -1], [-1, 1]].map(([side, down]) => [x + side * 4, y + down * 14, side, 1]),
]

// ---- the frame ----

/**
 * The point of the screen the camera looks at: the middle of what the panels leave free.
 * `free` holds the pixels covered on each side; a side that would leave nothing is ignored.
 */
export function focusPoint({ width, height, layer, layout, free }) {
  if (layout === 'computer') {
    return { x: layer === 'map' ? width * 0.58 : (width - 536) / 2, y: height * 0.5 }
  }
  if (layout === 'sideways') {
    return layer === 'map' ? { x: width * 0.72, y: height * 0.5 } : { x: width * 0.22, y: height * 0.42 }
  }
  const top = free.top > 0 && free.top < height / 3 ? free.top : 56
  if (layer === 'stop') {
    // Only the band behind the header of the place shows the map, right of its name.
    return { x: width * 0.78, y: top + (height <= 720 ? 80 : 104) * 0.55 }
  }
  const bottom = free.bottom > 0 && free.bottom < height - top - 40 ? free.bottom : 0
  return { x: width / 2, y: top + (height - top - bottom) * 0.52 }
}

/** What the start hill takes around the point of the camera: with its record, or its name alone. */
const NEEDS = [{ side: 44, up: 44, down: 10 }, { side: 44, up: 8, down: 16 }]

/**
 * With large text the panel is high and the buttons stand where the camera looks: then it looks
 * at the nearest point where a hill is clear of these boxes.
 */
export function clearPoint(point, boxes, { width, height }) {
  for (const { side, up, down } of NEEDS) {
    const clear = (x, y) => x >= side && x <= width - side && y >= up && y <= height - down
      && !boxes.some((b) => x + side > b.x && x - side < b.x + b.w && y + down > b.y && y - up < b.y + b.h)
    if (clear(point.x, point.y)) return point
    let best = null
    for (let y = up; y <= height - down; y += 4) {
      for (let x = side; x <= width - side; x += 4) {
        const far = Math.hypot(x - point.x, y - point.y)
        if ((!best || far < best.far) && clear(x, y)) best = { x, y, far }
      }
    }
    if (best) return { x: best.x, y: best.y }
  }
  return point
}

// ---- taps ----

/**
 * What a tap means. A name or a sleeve wins over any hill behind it; then the hill, the
 * dot or the land whose tap area holds the point, the nearest one first.
 */
export function hitTest(x, y, boxes, hits) {
  const box = boxes.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)
  if (box) return box
  let best = null
  let gap = 1
  for (const hit of hits) {
    const d = Math.hypot(hit.x - x, hit.y - y) / Math.max(TAP / 2, hit.r)
    if (d <= gap) [best, gap] = [hit, d]
  }
  return best
}

/** The place in the middle of the map. */
export function middleOf(focus, hits) {
  let best = null
  let gap = Infinity
  for (const hit of hits) {
    const d = Math.hypot(hit.x - focus.x, hit.y - focus.y)
    if (d < gap) [best, gap] = [hit, d]
  }
  return best
}

// ---- flights ----

export const easeOut = (t) => 1 - (1 - t) ** 3

/** Between two cameras or focus points; a longitude goes the short way round. */
export function mix(a, b, t) {
  return Object.fromEntries(Object.keys(b).map((key) => {
    let d = b[key] - a[key]
    if (key === 'lng') d = wrapLng(d)
    return [key, t >= 1 ? b[key] : a[key] + d * t]
  }))
}
