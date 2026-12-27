// What the three views share: where the camera looks, the frames
// (drawn only when something changed), fingers, wheel and keys, and the flat layer of
// names, sleeves and threads over the 3D. No React here.
import useStore from '../stores/useStore'
import useShopStore from '../stores/useShopStore'
import usePlayerStore from '../stores/usePlayerStore'
import useSceneStore from '../stores/useSceneStore'
import afterResize from './afterResize'
import { announce, useNote } from './announce'
import { nextPlaces, start } from './mapData'
import { clearPoint, easeOut, focusPoint, hitTest, middleOf, mix } from './mapMath'
import { pixelRatio } from './mapRenderer'
import { readColours } from '../tokens/labels'
import { layoutNames, paintName } from '../components/Names'
import { paintSleeve } from '../components/Sleeves'
import { paintAim, paintDot, paintRing, paintThread } from '../components/Thread'

export const FLIGHT = 800 // ms, --fly of styles/tokens.css
const CHOICE = 250 // ms between two choices of names while the map moves
const DRAG = 8 // pixels a finger may move and still have tapped
const STEP = 80 // pixels one press of an arrow moves the map
/** What covers the map: no name and no sleeve is drawn under it. */
const BLOCKERS = [
  '[data-covers]:not([data-covers="top"])', '[data-part="TopBar"] > *', '[data-part="ViewSwitch"]',
  '.zoom', '[data-part="Note"]', '[data-part="PlayerStrip"]', '.world-year', '.world-credit',
  // On a computer the home is a card and the bar stands on the map, not under it.
  '.app[data-layout="computer"] .home-side', '[data-part="BottomBar"]',
  // The whole top bar, not only its buttons: it fades into the map, a name under it could not be read.
  '.app-top',
  // Held sideways the home page is a band of paper from top to bottom, also where it holds no words.
  '.app[data-layout="sideways"][data-layer="map"]:not([data-flat]) .home',
].join()
/** What stands over the map of a phone from the start. */
const FURNITURE = '.app-top, [data-part="ViewSwitch"], .zoom, [data-covers="bottom"]'
const FADE = 20 // pixels above a panel at the bottom where it already hides what is under it

const remembered = new Map() // view -> camera, kept while another view is open

const still = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** The stops still ahead: of the walk, after the open place, or of the first walk. */
export function plannedRoute({ stop, walk, trail, details }, counts) {
  const walks = details?.walks
  if (stop) {
    if (stop.kind !== 'genre') return []
    const stops = walk && walks?.find((w) => w.id === walk.id)?.stops
    if (stops) return stops.slice(walk.i, walk.i + 4).map((s) => s.genre)
    const next = nextPlaces(stop, counts).find((p) => p.kind === 'genre')
    return next ? [stop.id, next.id] : []
  }
  if (trail.some((p) => p.kind === 'genre')) return []
  return walks?.[0]?.stops.slice(0, 4).map((s) => s.genre) ?? []
}

/** What the views need to know of the stores. */
export function readInfo(name) {
  const store = useStore.getState()
  const { counts, health, mode } = useShopStore.getState()
  const player = usePlayerStore.getState()
  const kind = name === 'earth' ? 'city' : 'genre'
  const sounding = player.status === 'playing' || player.status === 'loading' ? player.place : null
  return {
    counts,
    known: Object.keys(counts).length > 0,
    live: health === 'ok' && mode !== 'off', // numbers and sleeves only then
    year: store.year,
    open: [...new Set([store.stop, sounding].filter((p) => p?.kind === kind).map((p) => p.id))],
    planned: plannedRoute(store, counts),
    walked: store.trail,
    routes: store.cities?.routes ?? [],
  }
}

/**
 * view: the scene; host and canvas: where it draws; name: 'genres' | 'earth' | 'planet'.
 * device: the layout and covered sides of the screen, which frame the first picture.
 * onFirstFrame: once, when the first picture is on screen.
 */
export function createStage({ name, view, host, canvas, device: screen, onFirstFrame }) {
  const context = canvas.getContext('2d')
  const widths = new Map()
  let colours = readColours()
  let size = { width: 0, height: 0 }
  let device = screen
  let cam = null
  let focus = null
  let flight = null
  let info = readInfo(name)
  let painted = { boxes: [], hits: [], words: [], sleeves: 0 }
  let kept = new Map() // the names and sleeves on screen, and where each stands on its hill
  let walls = [] // what covers the map
  let chosen = 0 // when room was last given
  let moving = false // the last picture was one of a map that moves
  let stale = true // something outside changed: room is given in the next picture
  let request = 0
  let aimedAt = '' // the open place the camera has already flown to
  let touched = false // the visitor moved the map: nothing moves it for them afterwards
  let homeStart = null
  let written = useSceneStore.getState().earth
  let first = true
  let dead = false
  let timers = []

  const target = () => flight?.to ?? cam

  const measure = (text, font) => {
    const key = `${font} ${text}`
    if (!widths.has(key)) {
      context.font = font
      widths.set(key, context.measureText(text).width)
    }
    return widths.get(key)
  }

  function blocked(what = BLOCKERS) {
    const origin = canvas.getBoundingClientRect()
    return [...document.querySelectorAll(what)].map((element) => {
      const box = element.getBoundingClientRect()
      const above = element.dataset.covers === 'bottom' ? FADE : 4
      return { x: box.left - origin.left - 4, y: box.top - origin.top - above, w: box.width && box.width + 8, h: box.height && box.height + above + 4 }
    }).filter((box) => box.w && box.h)
  }

  /**
   * Under a finger and in flight the names stay where they stand on their hills: choosing again
   * in every picture is slow, and they would jump. Now and then those that came into view get
   * what room there is. At rest all are chosen again.
   */
  function room(now) {
    const moves = !!flight || !!turning || (gesture && pointers.size > 0)
    const choose = !moves || stale || (moving && now - chosen > CHOICE)
    if (choose) walls = blocked()
    if (choose || !moving) chosen = now
    ;[moving, stale] = [moves, false]
    return { blocked: walls, kept, moving, choose }
  }

  function paint(now) {
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    // Saved, and restored at the end: once a picture is on screen, WebKit on Linux multiplies
    // a scale left on the context by the next one, and the names leave their places.
    context.save()
    context.scale(ratio, ratio)
    context.clearRect(0, 0, size.width, size.height)
    const scene = view.overlay(cam, focus, info)
    scene.under?.(context)
    for (const thread of scene.threads ?? []) {
      paintThread(context, thread.points, { colour: colours.way, paper: colours.paper, ...thread })
    }
    for (const dot of scene.dots ?? []) {
      paintDot(context, { ...dot, fill: colours[dot.fill], line: colours[dot.line] })
    }
    for (const ring of scene.rings ?? []) paintRing(context, ring, colours.way)
    // Behind an open place on a phone the map is a backdrop, and inert: no name and no
    // sleeve stands under the words of the place.
    const backdrop = device.layout !== 'computer' && !!useStore.getState().stop
    // With the keys, the place that Enter opens says its name whatever stands around it.
    const keyed = canvas.matches(':focus-visible')
    const aimed = keyed && !backdrop && middleOf(focus, scene.hits)
    const same = (item) => aimed && item.id === aimed.id && item.kind === aimed.kind
    const items = backdrop ? [] : aimed ? [
      { x: aimed.x, y: aimed.y, under: aimed.y, spots: undefined, count: '', ...scene.items.find(same), kind: aimed.kind, id: aimed.id, name: view.describe(aimed, { ...info, live: false }), strong: true, priority: Infinity },
      ...scene.items.filter((item) => !same(item)),
    ] : scene.items
    const placed = layoutNames(items, { ...size, ...room(now), measure })
    kept = placed.kept
    for (const sleeve of placed.sleeves) paintSleeve(context, sleeve, colours)
    for (const label of placed.names) paintName(context, label, colours)
    if (keyed) paintAim(context, focus, colours.ink)
    context.restore()
    painted = {
      boxes: placed.boxes,
      hits: scene.hits,
      words: placed.names.map((n) => (n.count ? `${n.text} ${n.count}` : n.text)),
      sleeves: placed.sleeves.length,
    }
  }

  function settled() {
    remembered.set(name, cam)
    const middle = middleOf(focus, painted.hits)
    useSceneStore.setState({ middle: middle ? { kind: middle.kind, id: middle.id } : null })
  }

  function render(now = performance.now()) {
    request = 0
    if (dead || !cam || !size.width) return
    let landed = null
    if (flight) {
      const t = Math.min(1, Math.max(0, (now - flight.start) / FLIGHT))
      cam = mix(flight.from, flight.to, easeOut(t))
      focus = mix(flight.focusFrom, flight.focusTo, easeOut(t))
      if (t >= 1) [landed, flight] = [flight, null]
    }
    view.draw(cam, focus)
    paint(now)
    if (flight) draw()
    else settled()
    landed?.then?.()
    if (first) {
      first = false
      onFirstFrame()
    }
  }

  /** Except on a computer a page hides the whole map: it is drawn again when the page closes. */
  const hidden = () => !first && device.layout !== 'computer' && !!useStore.getState().page

  /** Ask for one frame. Nothing is drawn while nothing changes, or while nobody sees it. */
  function draw() {
    if (!request && !dead && !hidden()) request = requestAnimationFrame(render)
  }

  /** What is on screen now, without waiting: before a key acts on the place in the middle. */
  function drawNow() {
    const landed = flight
    if (flight) [cam, focus, flight] = [flight.to, flight.focusTo, null]
    cancelAnimationFrame(request)
    render()
    landed?.then?.()
  }

  function go(to, focusTo = flight?.focusTo ?? focus, { then } = {}) {
    if (still() || !cam) {
      ;[cam, focus, flight] = [to, focusTo, null]
      then?.()
    } else {
      flight = { from: cam, to, focusFrom: focus, focusTo, start: performance.now(), then }
    }
    draw()
  }

  function frame() {
    const { layout, free } = device
    const { stop, page } = useStore.getState()
    const layer = page ? 'page' : stop ? 'stop' : 'map'
    const focus = focusPoint({ ...size, layer, layout, free })
    return {
      layout,
      focus: layer === 'map' && layout === 'portrait' ? clearPoint(focus, blocked(FURNITURE), size) : focus,
      start: start(info.counts)?.slug,
      from: useSceneStore.getState().earth,
    }
  }

  /** Something outside changed: the open place, the stock, the panels, the size. */
  function sync({ resized = false } = {}) {
    if (dead || !size.width || (hidden() && !resized)) return
    info = readInfo(name)
    stale = true
    view.update(info)
    const { stop } = useStore.getState()
    const key = stop ? `${stop.kind}:${stop.id}` : ''
    const here = frame()
    const aimed = stop && key !== aimedAt ? view.aim(stop, here) : null

    if (!cam) {
      cam = aimed ?? remembered.get(name) ?? view.home(here)
      focus = here.focus
      homeStart = here.start
      if (aimed) aimedAt = key
      draw()
      return
    }
    const to = flight?.focusTo ?? focus
    const moved = Math.abs(here.focus.x - to.x) > 1 || Math.abs(here.focus.y - to.y) > 1
    if (aimed) {
      aimedAt = key
      go(aimed, here.focus)
    } else if (!stop && aimedAt) {
      aimedAt = ''
      go(view.rest(target(), here), here.focus)
    } else if (!stop && !touched && (resized || moved || here.start !== homeStart)) {
      homeStart = here.start
      go(view.home(here), here.focus)
    } else if (moved) {
      go(target(), here.focus)
    } else {
      draw()
    }
    if (resized) drawNow() // a canvas that changed size is empty until drawn
  }

  function resize() {
    const [width, height] = [host.clientWidth, host.clientHeight]
    if (!width || !height || (width === size.width && height === size.height)) return
    size = { width, height }
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    view.resize(width, height, pixelRatio())
    widths.clear()
    sync({ resized: true })
  }

  /** The visitor finished a gesture. */
  function moveEnded() {
    remembered.set(name, target())
    if (!view.address) return
    written = view.address(target(), device.layout)
    useSceneStore.setState({ earth: written })
  }

  function zoom(factor) {
    if (!cam) return
    touched = true
    go(view.zoom(target(), factor), undefined, { then: moveEnded })
  }

  function open(place) {
    if (!place) return
    if (place.kind === 'family') {
      touched = true
      go(view.family(target(), place.id))
      return
    }
    useStore.getState().open({ kind: place.kind, id: place.id }, { sound: true })
  }

  function later(run, ms) {
    const timer = setTimeout(run, ms)
    timers.push(timer)
    return timer
  }

  let speaking = 0
  /** Arrows: move by steps and say which place is in the middle now. */
  function move(dx, dy) {
    if (!cam) return
    touched = true
    go(view.pan(target(), -dx * STEP, -dy * STEP), undefined, { then: moveEnded })
    sayMiddle()
  }

  /** Which place Enter would open. */
  function sayMiddle() {
    clearTimeout(speaking)
    speaking = later(() => {
      if (!cam || document.activeElement !== canvas) return
      drawNow()
      const middle = middleOf(focus, painted.hits)
      const words = middle && view.describe(middle, info)
      if (words) announce(words)
    }, 400)
  }

  function focused() {
    draw()
    if (canvas.matches(':focus-visible')) sayMiddle()
  }

  // ---- fingers, mouse, wheel, keys

  const pointers = new Map()
  let travelled = 0
  let pinch = 0
  let gesture = false // more than a tap: a drag or two fingers

  function down(event) {
    if (!pointers.size) [travelled, gesture] = [0, false]
    pointers.set(event.pointerId, [event.clientX, event.clientY])
    pinch = 0
    if (pointers.size > 1) gesture = true
    canvas.setPointerCapture?.(event.pointerId)
  }

  function drag(event) {
    const from = pointers.get(event.pointerId)
    if (!from || !cam) return
    const [dx, dy] = [event.clientX - from[0], event.clientY - from[1]]
    pointers.set(event.pointerId, [event.clientX, event.clientY])
    travelled += Math.abs(dx) + Math.abs(dy)
    if (pointers.size > 1) {
      const [a, b] = [...pointers.values()]
      const apart = Math.hypot(a[0] - b[0], a[1] - b[1])
      if (pinch && apart) {
        ;[cam, flight] = [view.zoom(cam, apart / pinch), null]
        touched = true
        draw()
      }
      pinch = apart
      return
    }
    if (travelled < DRAG) return
    gesture = touched = true
    ;[cam, flight] = [view.pan(cam, dx, dy), null]
    draw()
  }

  function up(event) {
    if (!pointers.delete(event.pointerId)) return
    pinch = 0
    if (pointers.size || !gesture) return
    moveEnded()
    draw()
  }

  function tap(event) {
    if (gesture || !cam) return
    const origin = canvas.getBoundingClientRect()
    const [x, y] = [event.clientX - origin.left, event.clientY - origin.top]
    open(hitTest(x, y, painted.boxes, [])
      ?? (view.land ? view.land(cam, focus, x, y) : hitTest(x, y, [], painted.hits)))
  }

  let turning = 0
  function wheel(event) {
    event.preventDefault()
    if (!cam) return
    touched = true
    ;[cam, flight] = [view.zoom(cam, Math.exp(-event.deltaY * 0.0015)), null]
    draw()
    clearTimeout(turning)
    turning = later(() => {
      turning = 0
      moveEnded()
      draw()
    }, 250)
  }

  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

  function key(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (ARROWS[event.key]) move(...ARROWS[event.key])
    else if (event.key === '+' || event.key === '=') zoom(1.4)
    else if (event.key === '-') zoom(1 / 1.4)
    else if (event.key === 'Enter') {
      if (!cam) return
      drawNow()
      open(middleOf(focus, painted.hits))
    } else return
    event.preventDefault() // the keys of the page leave this one alone
  }

  const listeners = {
    pointerdown: down, pointermove: drag, pointerup: up, pointercancel: up, click: tap,
    keydown: key, focus: focused, blur: draw,
  }
  for (const [type, listener] of Object.entries(listeners)) canvas.addEventListener(type, listener)
  canvas.addEventListener('wheel', wheel, { passive: false })

  const changed = (keys) => (now, before) => { if (keys.some((k) => now[k] !== before[k])) sync() }
  const subscriptions = [
    useStore.subscribe(changed(['stop', 'page', 'trail', 'walk', 'year', 'details', 'cities', 'map'])),
    useShopStore.subscribe(changed(['counts', 'health', 'mode'])),
    usePlayerStore.subscribe(changed(['place', 'status'])),
    useNote.subscribe(draw),
    useSceneStore.subscribe((now, before) => {
      // The address was read again (Back, Forward): look where it says.
      if (now.earth === before.earth || now.earth === written || !view.address || !cam) return
      written = now.earth
      if (now.earth) go(view.home(frame()))
    }),
  ]
  useSceneStore.setState({ zoomBy: zoom, move })

  const unwatch = afterResize([host], resize)
  resize()
  const fonts = () => {
    if (dead) return
    widths.clear()
    kept = new Map()
    colours = readColours()
    draw()
  }
  Promise.all([500, 700].map((weight) => document.fonts?.load(`${weight} 15px "Space Grotesk"`))).then(fonts, fonts)

  // For the browser tests: what is on screen, and where.
  canvas.places = () => ({ ...painted, focus, camera: cam, flying: !!flight })

  return {
    /** The layout or the covered sides changed. */
    frame(next) {
      device = next
      if (!size.width) resize()
      else sync()
    },
    redraw: draw,
    sync,
    destroy() {
      if (cam) remembered.set(name, target())
      dead = true
      cancelAnimationFrame(request)
      for (const timer of timers) clearTimeout(timer)
      timers = []
      unwatch()
      for (const stop of subscriptions) stop()
      for (const [type, listener] of Object.entries(listeners)) canvas.removeEventListener(type, listener)
      canvas.removeEventListener('wheel', wheel)
      delete canvas.places
      useSceneStore.setState({ zoomBy: () => {}, move: () => {}, middle: null })
    },
  }
}
