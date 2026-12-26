// The Genres view: hills on a land, seen from above at a tilt.
// A scene without React: lib/mapStage.js moves its camera and asks for each frame.
import { PerspectiveCamera, Scene } from 'three'
import { createHills } from './Hills'
import { hillSpots, regionSpots, twoLines } from '../lib/regions'
import { TYPE } from '../tokens/labels'
import { createRenderer } from '../lib/mapRenderer'
import { disposeTree, releaseRenderer } from '../lib/releaseRenderer'
import {
  FOCAL, NEAREST, boundsOf, clamp, familyMode, farthest, hillHeight, hillRadius, panMap, projectMap,
} from '../lib/mapMath'
import { css, labelColour, regionColour } from '../lib/hillColour'
import { count, t } from '../lib/words'

const TILT = 50
/** Nearer than this the families are not named any more: the genres say enough. */
const CLOSE = 64
/** The top bar fades what is under it: no family name there. */
const TOP = 50

/** The room of a hill on screen. */
const boxOf = (h) => ({ x: h.x - h.r * 0.8, y: h.y - h.r * 0.6, w: h.r * 1.6, h: h.r * 1.2 })

export default function createGenreView({ host, data }) {
  const { genres, families } = data.map
  const hues = Object.fromEntries(families.map((f) => [f.id, f.hue]))
  const bySlug = new Map(genres.map((g) => [g.slug, g]))
  const bounds = boundsOf(genres)
  const renderer = createRenderer(host)
  const scene = new Scene()
  const camera = new PerspectiveCamera(50, 1, 1, 6000)
  const hills = createHills(genres, hues)
  scene.add(hills.group)
  let size = { width: 1, height: 1 }

  const limit = () => farthest(bounds, size.width, size.height)
  const inside = (cam) => ({ ...cam, x: clamp(cam.x, bounds.left, bounds.right), z: clamp(cam.z, bounds.top, bounds.bottom) })
  const restDistance = (layout) => (layout === 'computer' ? 82 : layout === 'sideways' ? 66 : 76)

  /** Point of a genre: its foot, or the top of its hill. */
  const spot = (cam, focus, genre, up = 1) => projectMap(cam, focus, genre.x, hillHeight(genre.size) * up, genre.z)

  return {
    canvas: renderer.domElement,

    resize(width, height, ratio) {
      size = { width, height }
      renderer.setPixelRatio(ratio)
      renderer.setSize(width, height)
    },

    /**
     * At rest, the start genre in what is free. When it stands at the edge of the map the
     * camera looks further in, so that the screen is not left half empty.
     */
    home({ layout, focus, start }) {
      const d = restDistance(layout)
      const genre = bySlug.get(start) ?? genres[0]
      // Half of what the screen shows from side to side, in units.
      const half = Math.min(focus.x, size.width - focus.x) * (d / FOCAL) * 0.6
      const x = bounds.right - bounds.left > half * 2 ? clamp(genre.x, bounds.left + half, bounds.right - half) : (bounds.left + bounds.right) / 2
      // Units per pixel from top to bottom, seen at a tilt. The far edge of the map may
      // come down to 120 px; the start genre stays at least 170 px from the top. On a
      // computer it may stand under the focus, so that the far edge comes down and the
      // families there have room for their names under the top bar.
      const deep = d / (FOCAL * Math.sin((TILT * Math.PI) / 180))
      const lower = layout === 'computer' ? 110 : 0
      const z = clamp(bounds.top + (focus.y - 120) * deep, genre.z - lower * deep, genre.z + Math.max(0, focus.y - 170) * deep)
      return { x, z, d, p: TILT }
    },

    /** The camera for an open place, or null when the place is not on this map. */
    aim(stop, { layout }) {
      const genre = stop?.kind === 'genre' && bySlug.get(stop.id)
      if (!genre) return null
      return { x: genre.x, z: genre.z, d: layout === 'computer' ? 50 : 74, p: TILT - 2 }
    },

    rest: (cam, { layout }) => ({ ...cam, d: Math.max(cam.d, restDistance(layout)), p: TILT }),
    pan: (cam, dx, dy) => inside(panMap(cam, dx, dy)),
    zoom(cam, factor) {
      const d = clamp(cam.d / factor, NEAREST, limit())
      if (d <= cam.d) return { ...cam, d }
      // Going away, the camera comes to the middle of the map: all of it ends up in view.
      const t = (d - cam.d) / (limit() - cam.d)
      return { ...cam, d, x: cam.x + ((bounds.left + bounds.right) / 2 - cam.x) * t, z: cam.z + ((bounds.top + bounds.bottom) / 2 - cam.z) * t }
    },

    update: (info) => hills.update(info),

    draw(cam, focus) {
      const { width, height } = size
      const tilt = (cam.p * Math.PI) / 180
      camera.fov = (2 * Math.atan(height / 2 / FOCAL) * 180) / Math.PI
      camera.aspect = width / height
      // The middle of the view stands at `focus`, not at the middle of the screen.
      camera.setViewOffset(width, height, width / 2 - focus.x, height / 2 - focus.y, width, height)
      camera.position.set(cam.x, cam.d * Math.sin(tilt), cam.z + cam.d * Math.cos(tilt))
      camera.lookAt(cam.x, 0, cam.z)
      hills.uniforms.uDistance.value = cam.d
      renderer.render(scene, camera)
    },

    /** What is drawn flat over the scene, in screen pixels. */
    overlay(cam, focus, info) {
      const { width, height } = size
      const items = []
      const hits = []
      const open = new Set(info.open)
      if (familyMode(cam.d) && !info.open.length) {
        const members = (id) => genres.filter((g) => g.family === id).length
        for (const family of families) {
          const point = projectMap(cam, focus, family.x, 0, family.z)
          if (!point) continue
          hits.push({ kind: 'family', id: family.id, x: point.x, y: point.y, r: 40 })
          items.push({ kind: 'family', id: family.id, name: family.name, count: '', strong: true, size: 16, inside: true, x: point.x, y: point.y, s: point.k, priority: members(family.id) })
        }
        return { items, hits }
      }
      const side = clamp((FOCAL / cam.d) * 2.3, 24, 46)
      const hills = []
      for (const genre of genres) {
        const foot = spot(cam, focus, genre, 0)
        if (!foot) continue
        const reach = hillRadius(genre.size) * foot.k
        if (foot.x < -reach || foot.x > width + reach || foot.y < -reach * 2 - 60 || foot.y > height + reach) continue
        const top = spot(cam, focus, genre)
        const middle = (top.y + foot.y) / 2
        hits.push({ kind: 'genre', id: genre.slug, x: foot.x, y: middle, r: reach * 0.95 })
        const later = info.year !== null && genre.year > info.year
        const fog = clamp((foot.depth / cam.d - 1.22) * 1.5, 0, 0.72)
        const n = info.counts[genre.slug] ?? 0
        const box = boxOf({ x: foot.x, y: middle, r: reach })
        hills.push({ genre, family: genre.family, x: foot.x, y: middle, r: reach, box, top, later, fog, n })
      }
      // No name may cover a hill with records.
      const stocked = hills.filter((h) => h.n > 0 && !h.later).map((h) => h.box)
      const all = hills.map((h) => h.box)
      // Where the names of the hills would like to stand: a family name goes around them.
      const wished = hills.filter((h) => !h.later && h.fog <= 0.6)
        .map((h) => ({ x: h.top.x - h.genre.name.length * 3.8, y: h.top.y - 8, w: h.genre.name.length * 7.6, h: 20 }))
      for (const hill of hills) {
        const { genre, top, later, fog, n } = hill
        if (later || (fog > 0.6 && !open.has(genre.slug))) continue
        const s = side * ((top.k * cam.d) / FOCAL)
        const sleeve = n > 0 && info.live && fog < 0.42 && !open.has(genre.slug)
          ? { x: top.x, y: top.y + 4, s, tint: css(labelColour(hues[genre.family])) }
          : null
        items.push({
          kind: 'genre',
          id: genre.slug,
          name: genre.name,
          count: n > 0 && info.live ? count(n) : '',
          strong: n > 0,
          x: top.x,
          y: top.y + (n > 0 ? 11 + hill.r * 0.3 : 2),
          s: hill.r,
          under: top.y + 14,
          sleeve,
          soft: all,
          ground: hill.box,
          // Worked out when it is read: not while the map moves.
          get later() { return hillSpots(hill, hills) },
          ...(!n && { avoid: stocked, small: genre.size <= 3 ? TYPE.small : undefined }),
          priority: (open.has(genre.slug) ? 1e6 : 0) + (info.planned.includes(genre.slug) ? 1e4 : 0)
            + (n > 0 ? 1e3 + Math.min(900, n) : 0) + genre.size - fog * 2e3,
        })
      }
      // The families, as the regions of the map: after the genres with records, before the others.
      if (cam.d >= CLOSE && !info.open.length) {
        const seen = hills.filter((h) => !h.later && h.x > 0 && h.x < width && h.y > 0 && h.y < height)
        for (const family of families) {
          const middle = projectMap(cam, focus, family.x, 0, family.z)
          const own = seen.filter((h) => h.family === family.id).length
          if (!own || !middle) continue
          items.push({
            kind: 'family',
            id: family.id,
            name: family.name,
            lines: twoLines(family.name).map((line) => line.toUpperCase()),
            count: '',
            strong: true,
            size: width < 600 ? TYPE.areaSmall : TYPE.area,
            spacing: TYPE.areaSpacing,
            small: TYPE.small,
            colour: css(regionColour(family.hue)),
            x: middle.x,
            y: middle.y,
            s: middle.k,
            get spots() { return regionSpots(family.id, seen) },
            avoid: [...stocked, { x: 0, y: 0, w: width, h: TOP }],
            soft: [...all, ...wished],
            priority: 900 + own,
          })
        }
      }
      const tops = (slugs) => slugs.map((slug) => bySlug.get(slug)).filter(Boolean).map((g) => spot(cam, focus, g))
      const ring = info.open.map((slug) => bySlug.get(slug)).filter(Boolean).map((genre) => {
        const r = hillRadius(genre.size) * 1.06
        return Array.from({ length: 40 }, (_, i) => {
          const a = (i / 40) * Math.PI * 2
          return projectMap(cam, focus, genre.x + Math.cos(a) * r, 0, genre.z + Math.sin(a) * r)
        })
      })
      return {
        items,
        hits,
        rings: ring,
        threads: [
          { points: tops(info.planned), dashed: true },
          { points: tops(info.walked.filter((p) => p.kind === 'genre').map((p) => p.id)), dots: true },
        ],
      }
    },

    /** A family name: fly down to its hills. */
    family(cam, id) {
      const family = families.find((f) => f.id === id)
      return family && { x: family.x, z: family.z, d: Math.min(cam.d, 76), p: TILT }
    },

    /** What a screen reader is told about a place in the middle. */
    describe({ kind, id }, info) {
      if (kind === 'family') return families.find((f) => f.id === id)?.name
      const name = bySlug.get(id)?.name
      const n = info.live ? info.counts[id] ?? 0 : 0
      return n > 0 ? t('{name}, {n} in stock', { name, n: count(n) }) : name
    },

    dispose() {
      disposeTree(scene, renderer)
      releaseRenderer(renderer)
    },
  }
}
