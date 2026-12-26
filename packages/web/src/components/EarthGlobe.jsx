// Owner: lot 4 (views3d). The Cities view: the Earth in daylight, a dot per city, the
// routes of the open one. globe.gl draws the sea; the land, the coasts and the borders
// are meshes of our own. Nothing turns by itself and no frame is drawn unasked.
import Globe from 'globe.gl'
import {
  BufferAttribute, BufferGeometry, DoubleSide, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial,
} from 'three'
import { feature, mesh } from 'topojson-client'
import './EarthGlobe.css'
import { disposeTree, releaseRenderer } from '../lib/releaseRenderer'
import { pixelRatio } from '../lib/mapRenderer'
import { band, segments, toSphere, triangles } from '../lib/earthMesh'
import { aimGlobe, globeMoves, onScreen } from '../lib/globeCamera'
import { RADIUS, arc, citySpots, cityWeights, projectGlobe } from '../lib/mapMath'
import { t } from '../lib/words'

export const BORDERS_URL = '/geo/countries-110m.json' // world-atlas, see the licence beside it

const HOME = { lat: 46, lng: 9 }

function geometry(points, radius) {
  const made = new BufferGeometry()
  made.setAttribute('position', new BufferAttribute(toSphere(points, radius), 3))
  return made
}

const flat = (color) => new MeshBasicMaterial({ color, side: DoubleSide })

/** The land with its borders, over the sea; a band of shallow water along the coasts. */
export function earthLayers(topology) {
  const land = feature(topology, topology.objects.land).features.flatMap((f) => (
    f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
  ))
  const coast = segments(mesh(topology, topology.objects.countries, (a, b) => a === b).coordinates)
  const borders = segments(mesh(topology, topology.objects.countries).coordinates)
  return [
    new Mesh(geometry(band(coast, 0.9), RADIUS + 0.06), flat('#C1D1D5')),
    new Mesh(geometry(band(coast, 0.4), RADIUS + 0.12), flat('#B4C6CB')),
    new Mesh(geometry(triangles(land), RADIUS + 0.2), flat('#EFF1EA')),
    new LineSegments(geometry(borders, RADIUS + 0.3), new LineBasicMaterial({ color: '#B9C2B8' })),
  ]
}

const inStock = (city, counts) => city.genres.some((slug) => counts[slug] > 0)

/** Where an Earth with no city open is looked at from. */
export function homeState(layout, { width, height }, from) {
  const r = layout === 'computer' ? height * 0.8 : layout === 'sideways' ? height * 1.3 : width * 1.5
  // An address may carry where the visitor had turned the Earth to.
  return from ? { lat: from.lat, lng: from.lng, r: r * (from.zoom || 1) } : { ...HOME, r }
}

export default function createEarthView({ host, redraw, cities, failed }) {
  const box = document.createElement('div')
  host.appendChild(box)
  const globe = new Globe(box, { rendererConfig: { antialias: true, alpha: true }, waitForGlobeReady: false, animateIn: false })
  globe.pauseAnimation() // it would draw sixty times a second, forever
  globe.showAtmosphere(false)
    .backgroundColor('rgba(0,0,0,0)')
    .enablePointerInteraction(false)
    .globeMaterial(flat('#CBD9DD'))
    .onGlobeReady(redraw)
  const renderer = globe.renderer()
  renderer.setPixelRatio(pixelRatio())
  globe.controls().enabled = false
  // Taken off now, while the canvas is still in the page: React takes it out before this
  // view is disposed, and the controls would then leave a listener on the document that
  // keeps the whole scene in memory.
  globe.controls().disconnect()
  const scene = globe.scene()
  let size = { width: 1, height: 1 }
  let gone = false

  const load = () => fetch(BORDERS_URL)
    .then((response) => {
      if (!response.ok) throw new Error(`${BORDERS_URL}: ${response.status}`)
      return response.json()
    })
    .then((topology) => {
      if (gone) return
      scene.add(...earthLayers(topology))
      redraw()
    })
    .catch(() => { if (!gone) failed(load) })
  load()

  const open = (stop) => stop?.kind === 'city' && cities().find((c) => c.id === stop.id)

  return {
    canvas: renderer.domElement,
    ...globeMoves(() => [Math.min(size.width, size.height) * 0.4, Math.max(size.width, size.height) * 4]),

    resize(width, height, ratio) {
      // Given once to globe.gl, which applies it a moment later and only then.
      if (size.width === 1) globe.width(width).height(height)
      size = { width, height }
      box.firstElementChild.style.width = `${width}px`
      box.firstElementChild.style.height = `${height}px`
      renderer.setPixelRatio(ratio)
      renderer.setSize(width, height)
    },

    home: ({ layout, from }) => homeState(layout, size, from),

    aim(stop) {
      const city = open(stop)
      return city ? { lat: city.lat, lng: city.lng, r: 620 } : null
    },

    rest: (state, { layout }) => ({ ...state, r: Math.min(state.r, homeState(layout, size).r) }),

    /** The zoom of the address: 1 is the Earth as first seen. */
    address: (state, layout) => ({
      lat: +state.lat.toFixed(2),
      lng: +state.lng.toFixed(2),
      zoom: +(state.r / homeState(layout, size).r).toFixed(2),
    }),

    update() {},

    draw(state, focus) {
      aimGlobe(globe.camera(), state, focus, size)
      renderer.render(scene, globe.camera())
    },

    overlay(state, focus, info) {
      const seen = (lat, lng, lift) => projectGlobe(state, focus, size.height, lat, lng, lift)
      const all = cities()
      const items = []
      const hits = []
      const dots = []
      const openId = info.open[0]
      const weights = cityWeights(all, info.routes)
      for (const city of all) {
        const point = seen(city.lat, city.lng)
        if (!onScreen(point, size)) continue
        const here = city.id === openId
        const stocked = inStock(city, info.counts)
        const hollow = info.known && !stocked
        dots.push({
          x: point.x,
          y: point.y,
          r: here ? 7 : hollow ? 3.5 : 4,
          fill: here ? 'way' : hollow ? 'paper' : 'ink',
          line: hollow && !here ? 'ink' : 'paper',
          width: hollow && !here ? 2 : 1.5,
        })
        hits.push({ kind: 'city', id: city.id, x: point.x, y: point.y, r: 0 })
        items.push({
          kind: 'city',
          id: city.id,
          name: city.name,
          count: '',
          strong: false,
          x: point.x,
          y: point.y + 16,
          spots: citySpots(point),
          priority: (here ? 1e6 : 0) + weights.get(city.id) + (stocked ? 0.5 : 0),
        })
      }
      // Rather not touching the dot of another city, and never over it: the name would seem its own.
      const room = dots.map((dot) => ({ x: dot.x - 5, y: dot.y - 5, w: 10, h: 10 }))
      items.forEach((item, i) => {
        item.soft = room
        item.avoid = dots.filter((_, k) => k !== i).map((dot) => ({ x: dot.x, y: dot.y, w: 0, h: 0 }))
      })
      // The routes of the open city, the latest first.
      const byId = new Map(all.map((c) => [c.id, c]))
      const routes = info.routes
        .filter((r) => r.from === openId || r.to === openId)
        .sort((a, b) => b.year - a.year)
        .slice(0, 6)
        .filter((r) => byId.has(r.from) && byId.has(r.to))
        .map((r) => ({
          dashed: true,
          arched: false,
          points: arc(byId.get(r.from), byId.get(r.to)).map((p) => {
            const point = seen(p.lat, p.lng, p.lift)
            return point.front ? point : null
          }),
        }))
      const walked = info.walked.filter((p) => p.kind === 'city').map((p) => byId.get(p.id)).filter(Boolean)
        .map((city) => seen(city.lat, city.lng)).map((point) => (point.front ? point : null))
      return { items, hits, dots, threads: [...routes, { points: walked }] }
    },

    describe({ id }) {
      const city = cities().find((c) => c.id === id)
      return city && t('{city}, {country}', { city: city.name, country: countryName(city.country) })
    },

    dispose() {
      gone = true
      globe.pauseAnimation()
      globe.controls().dispose()
      disposeTree(scene, renderer)
      globe._destructor?.()
      releaseRenderer(renderer)
      // globe.gl leaves its scene on the window, which would keep all of it in memory.
      if (window.scene === scene) delete window.scene
      box.remove()
    },
  }
}

function countryName(code) {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code
  } catch {
    return code
  }
}
