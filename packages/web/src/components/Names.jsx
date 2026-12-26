// The names on the map, with their sleeves: who gets room,
// and how a name is written. Drawn on a flat canvas over the 3D, with the font of the
// page: sharp at phone size, and a missing letter asks no other site.
import { HALO, TYPE } from '../tokens/labels'

const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
const clear = (box, others) => !others.some((other) => overlaps(box, other))
/** The box with `x` and `y` more pixels on each side. */
const wider = (box, x, y) => ({ x: box.x - x, y: box.y - y, w: box.w + 2 * x, h: box.h + 2 * y })
/** Pixels that two boxes share. */
const common = (a, b) => (overlaps(a, b)
  ? (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * (Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  : 0)
const squareOf = ({ x, y, s }) => ({ x: x - s / 2, y: y - s, w: s, h: s })
const keyOf = (item) => `${item.kind}:${item.id}`

export const fontOf = (weight, size) => `${weight} ${size}px ${TYPE.family}`

/** What a name gains by staying where it stood: a small difference does not move it. */
const STAY = 150
/** How far a name slides along its sleeve, in halves of its width. */
const SLIDES = [0, 0.25, -0.25, 0.5, -0.5, 0.75, -0.75, 1, -1]

// A place for a name: { u, v } from its hill, or from its sleeve, in sizes of it, then { dx, dy } in
// pixels. So a name finds its place again when the map has moved or grown.

/** The places around a sleeve: under it first, then beside it, then over it. */
function around({ sleeve, under }, wide) {
  const row = (v, dy, cost, lone) => SLIDES.map((part) => (
    { sleeve: true, u: 0, v, dx: part * (wide / 2), dy, cost: cost + Math.abs(part) * 100, slides: true, lone }))
  const beside = (up, cost) => [1, -1].map((side) => (
    { sleeve: true, u: side / 2, v: -up, dx: side * (wide / 2 + 8), dy: 0, cost, lone: true }))
  return [
    ...row(0, under - sleeve.y, 0), ...beside(1 / 2, 300), ...beside(1, 350), ...beside(0, 350),
    ...row(-1, -11, 350, true),
  ]
}

/** The spots of a name without a sleeve, as places. */
const placesOf = ({ x: left, y: top, s = 1, strong }, spots, wide) => spots.map(([x, y, side = 0, cost = 0]) => (
  { u: (x - left) / s, v: (y - top) / s, dx: side * (wide / 2), dy: 0, cost, lone: strong }))

function boxAt(item, { sleeve, u, v, dx, dy }, { w, h }) {
  const { x, y, s = 1 } = sleeve ? item.sleeve : item
  return { x: x + u * s + dx - w / 2, y: y + v * s + dy - h / 2, w, h }
}

/**
 * Gives room to sleeves and names, most important first: none over another, none cut by
 * the edge of the screen or by `blocked` (panels, buttons, bars).
 * item: { id, kind, name, count: ''|text, strong, x, y, s, sleeve: null|{ x, y, s, tint },
 *         under, priority, size, inside }
 * A sleeve is only drawn with its name, which says what place it is. With no room for both, the
 * name stands alone, like any other name:
 *   spots, later: [x, y, side, cost] places to try; side -1 or 1: the name ends or starts
 *                 at x. `later` is tried once every name has had its first choice.
 *   small: a smaller size, tried when no place takes the name at its own size.
 *   avoid: boxes it must not cover. soft: boxes it had better not cover; ground: its own among them.
 *   lines, spacing, colour: a name on several lines, spaced out, in its own colour.
 * `measure(text, font)` gives a width in pixels.
 *
 * kept: the `kept` of the last picture. A name stays where it stood if it can.
 * moving: the map moves under a finger or in flight. What is kept follows its hill, and goes when it
 * comes over something more important; the others only get room that is free, if `choose`.
 */
export function layoutNames(items, { width, height, blocked = [], measure, kept = new Map(), moving = false, choose = true }) {
  const taken = [...blocked]
  const placed = new Map() // 'kind:id' -> the box of the name, with its item, shape and place
  const onMap = (box) => box.x >= 2 && box.y >= 2 && box.x + box.w <= width - 2 && box.y + box.h <= height - 2 && clear(box, blocked)
  // Where records stand, drawn yet or not.
  const sleeves = items.filter((item) => item.sleeve).map((item) => ({ ...squareOf(item.sleeve), id: item.id }))

  function shapeOf(item, size) {
    const weight = item.strong ? 700 : 500
    const spacing = item.spacing ?? 0
    const lines = item.lines ?? [item.name]
    const wides = lines.map((line) => measure(line, fontOf(weight, size)) + spacing * line.length)
    const wide = Math.max(...wides) + (item.count ? measure(item.count, fontOf(700, TYPE.count)) + 5 : 0)
    return { lines, wides, wide, weight, spacing, size, w: wide + 10, h: size + 4 + (lines.length - 1) * (size + 3) }
  }

  /** The places where a name is whole and read as this one's, with their boxes, the best first. */
  function optionsOf(item, places, shape) {
    const was = kept.get(keyOf(item))?.place
    const all = was && !!was.sleeve === !!places[0]?.sleeve ? [was, ...places] : places
    const boxes = all.map((place) => {
      const box = boxAt(item, place, shape)
      // A family name near the edge is pushed back inside, and a name along its sleeve.
      return item.inside || place.slides ? { ...box, x: Math.min(Math.max(box.x, 4), width - box.w - 4) } : box
    })
    // Only what stands near can matter.
    const [left, top] = [Math.min(...boxes.map((b) => b.x)) - 9, Math.min(...boxes.map((b) => b.y)) - 9]
    const reach = { x: left, y: top, w: Math.max(...boxes.map((b) => b.x)) + shape.w + 9 - left, h: Math.max(...boxes.map((b) => b.y)) + shape.h + 9 - top }
    const near = (others = []) => others.filter((other) => other !== item.ground && other.id !== item.id && overlaps(reach, other))
    const [avoid, soft, others] = [near(item.avoid), near(item.soft), near(sleeves)]

    /** Pixels it covers of other hills, and what the place costs; Infinity where it is no place. */
    function priceOf({ cost, lone }, box) {
      // A name beside or over its sleeve stays 8 pixels from every other sleeve.
      if (!onMap(box) || !clear(box, avoid) || (lone && !clear(wider(box, 3, 5), others))) return Infinity
      const own = item.ground ? common(box, item.ground) : Infinity
      let price = cost
      for (const other of soft) {
        const over = common(box, other)
        if (over > own && over > box.w * box.h * 0.2) return Infinity
        price += over
      }
      return price
    }
    return all.map((place, i) => ({ place, box: boxes[i], price: priceOf(place, boxes[i]) - (place === was ? STAY : 0) }))
      .filter(({ price }) => price < Infinity)
      .sort((a, b) => a.price - b.price)
  }

  function put(item, shape, { box, place }, options) {
    const dx = place.dx + box.x - boxAt(item, place, shape).x
    const name = { ...box, item, shape, place: { ...place, dx }, options }
    if (place.sleeve) taken.push(wider(squareOf(item.sleeve), 3, 0))
    taken.push(name)
    placed.set(keyOf(item), name)
    return true
  }

  /** Room for a sleeve and its name; false when there is none for both. */
  function pair(item) {
    const sleeve = squareOf(item.sleeve)
    if (!onMap(sleeve)) return false
    const shape = shapeOf(item, item.size ?? TYPE.name)
    const options = optionsOf(item, around(item, shape.wide), shape)
    const found = clear(sleeve, taken) && options.find(({ box }) => clear(box, taken))
    if (found) return put(item, shape, found, options)
    // One name in the way moves, if it has somewhere else to go.
    for (const option of options) {
      const [name, ...more] = taken.filter((other) => overlaps(option.box, other) || overlaps(sleeve, other))
      if (more.length || !name.options) continue
      const rest = [option.box, sleeve, ...taken.filter((other) => other !== name)]
      const instead = name.options.find(({ box }) => clear(box, rest))
      if (!instead) continue
      Object.assign(name, instead.box, { place: instead.place })
      return put(item, shape, option, options)
    }
    return false
  }

  /** Room for a name alone, at one of its spots; false when there is none. */
  function write(item, spots, size) {
    const shape = shapeOf(item, size)
    const found = optionsOf(item, placesOf(item, spots, shape.wide), shape).find(({ box }) => clear(box, taken))
    return !!found && put(item, shape, found)
  }

  const waiting = []
  function give(item) {
    if (item.name === '' || (item.sleeve && pair(item))) return
    const spots = item.spots ?? [[item.x, item.y]]
    if (!write(item, spots, item.size ?? TYPE.name) && (item.later || item.small)) waiting.push([item, spots])
  }

  const sorted = [...items].sort((a, b) => b.priority - a.priority)
  for (const item of moving ? sorted : []) {
    const was = kept.get(keyOf(item))
    if (was && (item.sleeve || !was.place.sleeve)) {
      const box = boxAt(item, was.place, was.shape)
      // Two boxes may touch while the map moves: what is in them does not.
      const loose = (one) => clear(wider(one, -3, -3), taken)
      if (loose(box) && (!was.place.sleeve || loose(squareOf(item.sleeve)))) put(item, was.shape, { box, place: was.place })
    } else if (item.priority === Infinity) give(item)
  }
  for (const item of choose ? sorted : []) if (!placed.has(keyOf(item))) give(item)
  for (const [item, spots] of waiting) {
    const all = [...spots, ...(item.later ?? [])]
    if (!write(item, all, item.size ?? TYPE.name) && item.small) write(item, all, item.small)
  }
  return drawn(placed)
}

/** What to draw, and what a finger can meet: the sleeve of a place, then its name. */
function drawn(kept) {
  const [sleeves, names, boxes] = [[], [], []]
  for (const { x, y, w, h, item, place, shape } of kept.values()) {
    const { lines, wides, wide, size } = shape
    if (place.sleeve) {
      sleeves.push(item.sleeve)
      boxes.push({ id: item.id, kind: item.kind, ...squareOf(item.sleeve) })
    }
    boxes.push({ id: item.id, kind: item.kind, x, y, w, h })
    lines.forEach((text, i) => names.push({
      text,
      count: item.count,
      x: x + 5 + (item.lines ? (wide - wides[i]) / 2 : 0),
      y: y + h / 2 + (i - (lines.length - 1) / 2) * (size + 3),
      wide: wides[i],
      weight: shape.weight,
      size,
      spacing: shape.spacing,
      colour: item.colour,
      strong: item.strong,
    }))
  }
  return { sleeves, names, boxes, kept }
}

export function paintName(ctx, label, colours) {
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 4
  ctx.strokeStyle = HALO
  const write = (text, x, weight, size, colour) => {
    ctx.font = fontOf(weight, size)
    ctx.fillStyle = colour
    ctx.strokeText(text, x, label.y)
    ctx.fillText(text, x, label.y)
  }
  // Older browsers have no spacing: the name is then a little narrower than its room.
  if (label.spacing) ctx.letterSpacing = `${label.spacing}px`
  write(label.text, label.x, label.weight, label.size, label.colour ?? (label.strong ? colours.ink : colours.name))
  if (label.spacing) ctx.letterSpacing = '0px'
  if (label.count) write(label.count, label.x + label.wide + 5, 700, TYPE.count, colours.wayInk)
}
