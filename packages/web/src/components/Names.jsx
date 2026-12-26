// The names on the map, with their sleeves: who gets room,
// and how a name is written. Drawn on a flat canvas over the 3D, with the font of the
// page: sharp at phone size, and a missing letter asks no other site.
import { HALO, TYPE } from '../tokens/labels'

const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y

export const fontOf = (weight, size) => `${weight} ${size}px ${TYPE.family}`

/** Pixels of `box` that lie over `others`. */
function covered(box, others = []) {
  let sum = 0
  for (const o of others) {
    if (overlaps(box, o)) sum += (Math.min(box.x + box.w, o.x + o.w) - Math.max(box.x, o.x)) * (Math.min(box.y + box.h, o.y + o.h) - Math.max(box.y, o.y))
  }
  return sum
}

/**
 * Gives room to sleeves and names, most important first: none over another, none cut by
 * the edge of the screen or by `blocked` (panels, buttons, bars).
 * item: { id, kind, name, count: ''|text, strong, x, y, sleeve: null|{ x, y, s, tint },
 *         under, priority, size, inside }
 * A name may also have:
 *   spots, later: [x, y, side, cost] places to try; side -1 or 1: the name ends or starts
 *                 at x. `later` is tried once every name has had its first choice.
 *   small: a smaller size, tried when no place takes the name at its own size.
 *   avoid: boxes it must not cover. soft: boxes it had better not cover.
 *   lines, spacing, colour: a name on several lines, spaced out, in its own colour.
 * `measure(text, font)` gives a width in pixels.
 */
export function layoutNames(items, { width, height, blocked = [], measure }) {
  const taken = [...blocked]
  const sleeves = []
  const names = []
  const boxes = []
  const free = (box, others) => !others.some((other) => overlaps(box, other))
  const room = (box) => box.x >= 2 && box.y >= 2 && box.x + box.w <= width - 2 && box.y + box.h <= height - 2
    && free(box, taken)

  /** Writes the name at the best of the spots that have room; false when none has. */
  function write(item, spots, size) {
    const weight = item.strong ? 700 : 500
    const spacing = item.spacing ?? 0
    const lines = item.lines ?? [item.name]
    const wides = lines.map((line) => measure(line, fontOf(weight, size)) + spacing * line.length)
    const wide = Math.max(...wides)
    const more = item.count ? measure(item.count, fontOf(700, TYPE.count)) + 5 : 0
    const all = wide + more
    const leading = size + 3
    const high = size + 6 + (lines.length - 1) * leading
    let best = null
    for (const [x, y, side = 0, cost = 0] of spots) {
      if (best && cost >= best.price) continue // cannot do better than what is found
      // A family name near the edge is pushed back inside.
      const cx = item.inside ? Math.min(Math.max(x, all / 2 + 9), width - all / 2 - 9) : x + side * (all / 2)
      const box = { x: cx - all / 2 - 5, y: y - high / 2, w: all + 10, h: high }
      if (!room(box) || !free(box, item.avoid ?? [])) continue
      const price = cost + covered(box, item.soft)
      if (!best || price < best.price) best = { box, cx, y, price }
      if (!item.soft) break
    }
    if (!best) return false
    taken.push(best.box)
    lines.forEach((text, i) => names.push({
      text,
      count: item.count,
      x: best.cx - (item.lines ? wides[i] : all) / 2,
      y: best.y + (i - (lines.length - 1) / 2) * leading,
      wide: wides[i],
      weight,
      size,
      spacing,
      colour: item.colour,
      strong: item.strong,
    }))
    boxes.push({ id: item.id, kind: item.kind, ...best.box })
    return true
  }

  const waiting = []
  for (const item of [...items].sort((a, b) => b.priority - a.priority)) {
    let sleeve = null
    if (item.sleeve) {
      const { x, y: foot, s } = item.sleeve
      const box = { x: x - s / 2, y: foot - s, w: s, h: s }
      if (room(box)) {
        sleeve = item.sleeve
        sleeves.push(sleeve)
        taken.push({ x: box.x - 3, y: box.y, w: box.w + 6, h: box.h })
        boxes.push({ id: item.id, kind: item.kind, ...box })
      }
    }
    if (item.name === '') continue
    // Under its sleeve; when a neighbour stands there, beside it: a sleeve alone does not
    // say which place it is.
    const beside = (up) => [1, -1].map((side) => [sleeve.x + side * (sleeve.s / 2 + 8), sleeve.y - sleeve.s * up, side])
    const spots = sleeve
      ? [[item.x, item.under], ...beside(1 / 2), ...beside(1), ...beside(0), [item.x, sleeve.y - sleeve.s - 11]]
      : item.spots ?? [[item.x, item.y]]
    if (!write(item, spots, item.size ?? TYPE.name) && (item.later || item.small)) waiting.push([item, spots])
  }
  for (const [item, spots] of waiting) {
    const all = [...spots, ...(item.later ?? [])]
    if (!write(item, all, item.size ?? TYPE.name) && item.small) write(item, all, item.small)
  }
  return { sleeves, names, boxes }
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
