// Owner: lot 4 (views3d). The Planet view: one land per genre on one globe.
// A scene without React: lib/mapStage.js moves its camera and asks for each frame.
import {
  DataTexture, FloatType, Mesh, NearestFilter, OrthographicCamera, PerspectiveCamera, PlaneGeometry,
  RGBAFormat, Scene, ShaderMaterial, SphereGeometry, WebGLRenderTarget,
} from 'three'
import './GenrePlanet.css'
import { createRenderer } from '../lib/mapRenderer'
import { disposeTree, releaseRenderer } from '../lib/releaseRenderer'
import { BAKE_FRAGMENT, BAKE_VERTEX, PLANET_FRAGMENT, PLANET_VERTEX } from '../lib/planetShaders'
import { aimGlobe, globeMoves, onScreen } from '../lib/globeCamera'
import { RADIUS, globeAt, landAt, landLimit, planetPlaces, projectGlobe, unit } from '../lib/mapMath'
import { css, hillColour, labelColour } from '../lib/hillColour'
import { count, t } from '../lib/words'

const DEG = Math.PI / 180

/** A row of texels, read one by one in the shaders. */
function row(values, Type, type) {
  const texture = new DataTexture(new Type(values), values.length / 4, 1, RGBAFormat, type)
  texture.minFilter = texture.magFilter = NearestFilter
  texture.needsUpdate = true
  return texture
}

/** A point `reach` degrees away from a place, towards `bearing` radians. */
function around(place, reach, bearing) {
  const [lat, d] = [place.lat * DEG, reach * DEG]
  const north = Math.asin(Math.sin(lat) * Math.cos(d) + Math.cos(lat) * Math.sin(d) * Math.cos(bearing))
  const east = Math.atan2(Math.sin(bearing) * Math.sin(d) * Math.cos(lat), Math.cos(d) - Math.sin(lat) * Math.sin(north))
  return { lat: north / DEG, lng: place.lng + east / DEG }
}

export default function createPlanetView({ host, data }) {
  const { genres, families } = data.map
  const hues = Object.fromEntries(families.map((f) => [f.id, f.hue]))
  const bySlug = new Map(genres.map((g) => [g.slug, g]))
  const places = planetPlaces(genres)
  const limit = landLimit(genres.length)
  const renderer = createRenderer(host)
  let size = { width: 1, height: 1 }

  const where = row(genres.flatMap((g) => [...unit(places.get(g.slug).lat, places.get(g.slug).lng), 1]), Float32Array, FloatType)
  const colours = row(
    genres.flatMap((g) => [...hillColour(hues[g.family] ?? 180).map((v) => Math.round(v * 255)), 255]),
    Uint8Array,
  )

  // Who owns each place, drawn once. A context that comes back gets a new scene.
  const owner = new WebGLRenderTarget(1024, 512, { minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false })
  const bake = new Scene()
  bake.add(new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
    uniforms: { uPlaces: { value: where } },
    defines: { PLACES: genres.length },
    vertexShader: BAKE_VERTEX,
    fragmentShader: BAKE_FRAGMENT,
  })))
  renderer.setRenderTarget(owner)
  renderer.render(bake, new OrthographicCamera(-1, 1, 1, -1, 0, 1))
  renderer.setRenderTarget(null)
  disposeTree(bake, renderer)

  const scene = new Scene()
  const camera = new PerspectiveCamera()
  scene.add(new Mesh(
    new SphereGeometry(RADIUS, 128, 80),
    new ShaderMaterial({
      uniforms: {
        uOwner: { value: owner.texture }, uPlaces: { value: where }, uColours: { value: colours },
        uLimit: { value: limit * DEG },
      },
      vertexShader: PLANET_VERTEX,
      fragmentShader: PLANET_FRAGMENT,
    }),
  ))

  const sizes = ({ width, height }) => ({
    computer: { rest: height * 0.42, open: height * 0.56 },
    sideways: { rest: height * 0.56, open: 260 },
    portrait: { rest: width * 0.72, open: 330 },
  })
  const radius = (layout, which) => (sizes(size)[layout] ?? sizes(size).portrait)[which]
  const startPlace = (slug) => places.get(slug) ?? places.get(genres[0].slug)

  return {
    canvas: renderer.domElement,
    ...globeMoves(() => [Math.min(size.width, size.height) * 0.3, Math.max(size.width, size.height) * 2]),

    resize(width, height, ratio) {
      size = { width, height }
      renderer.setPixelRatio(ratio)
      renderer.setSize(width, height)
    },

    home({ layout, start }) {
      const place = startPlace(start)
      return { lat: place.lat - 4, lng: place.lng, r: radius(layout, 'rest') }
    },

    aim(stop, { layout }) {
      const place = stop?.kind === 'genre' && places.get(stop.id)
      return place ? { lat: place.lat, lng: place.lng, r: radius(layout, 'open') } : null
    },

    rest: (state, { layout }) => ({ ...state, r: Math.min(state.r, radius(layout, 'rest')) }),
    update() {},

    draw(state, focus) {
      aimGlobe(camera, state, focus, size)
      renderer.render(scene, camera)
    },

    overlay(state, focus, info) {
      const seen = (lat, lng, lift) => projectGlobe(state, focus, size.height, lat, lng, lift)
      const items = []
      const hits = []
      const open = new Set(info.open)
      for (const genre of genres) {
        const place = places.get(genre.slug)
        const point = seen(place.lat, place.lng)
        // At the rim of the globe a land is seen edge on: no name there.
        if (!onScreen(point, size)) continue
        hits.push({ kind: 'genre', id: genre.slug, x: point.x, y: point.y, r: 0 })
        const n = info.counts[genre.slug] ?? 0
        items.push({
          kind: 'genre',
          id: genre.slug,
          name: genre.name,
          count: n > 0 && info.live ? count(n) : '',
          strong: n > 0,
          x: point.x,
          y: point.y + 6,
          under: point.y + 13,
          sleeve: n > 0 && info.live && !open.has(genre.slug)
            ? { x: point.x, y: point.y, s: 28, tint: css(labelColour(hues[genre.family])) }
            : null,
          priority: (open.has(genre.slug) ? 1e6 : 0) + (n > 0 ? 100 + n : 0) + genre.size,
        })
      }
      const points = (slugs) => slugs.map((slug) => places.get(slug)).filter(Boolean)
        .map((place) => seen(place.lat, place.lng)).map((point) => (point.front ? point : null))
      return {
        items,
        hits,
        under(ctx) {
          ctx.strokeStyle = 'rgba(90, 112, 106, .16)'
          ctx.lineWidth = 1
          for (const out of [8, 18, 32]) {
            ctx.beginPath()
            ctx.arc(focus.x, focus.y, state.r + out, 0, Math.PI * 2)
            ctx.stroke()
          }
        },
        rings: info.open.map((slug) => places.get(slug)).filter(Boolean).map((place) => (
          Array.from({ length: 48 }, (_, i) => {
            const at = around(place, limit * 0.62, (i / 48) * Math.PI * 2)
            const point = seen(at.lat, at.lng)
            return point.front ? point : null
          })
        )),
        threads: [
          { points: points(info.planned), dashed: true },
          { points: points(info.walked.filter((p) => p.kind === 'genre').map((p) => p.id)), dots: true },
        ],
      }
    },

    /** A tap beside every name and sleeve: the land under the finger. */
    land(state, focus, x, y) {
      const at = globeAt(state, focus, size.height, x, y)
      const slug = at && landAt(places, at, limit)
      return slug ? { kind: 'genre', id: slug } : null
    },

    describe({ id }, info) {
      const name = bySlug.get(id)?.name
      const n = info.live ? info.counts[id] ?? 0 : 0
      return n > 0 ? t('{name}, {n} in stock', { name, n: count(n) }) : name
    },

    dispose() {
      where.dispose()
      colours.dispose()
      owner.dispose()
      disposeTree(scene, renderer)
      releaseRenderer(renderer)
    },
  }
}
