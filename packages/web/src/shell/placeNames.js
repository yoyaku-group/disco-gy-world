// Where the family names of the flat map stand.
export const TALL = 44

// `text`: how many times larger than usual the visitor reads.
const width = (name, text) => Math.max(TALL, name.length * 8.4 * text + 12)
const touch = (a, b) => Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) < TALL

/** Where each family name stands: at its family, moved a little rather than cover another. */
export default function placeNames(families, at, box) {
  const placed = []
  for (const family of families) {
    const w = width(family.name, box.text)
    const [x0, y0] = at(family.x, family.z)
    for (const [dx, dy] of [[0, 0], [0, -TALL], [0, TALL], [-w / 2, 0], [w / 2, 0], [0, -2 * TALL], [0, 2 * TALL]]) {
      const name = {
        id: family.id,
        name: family.name,
        w,
        x: Math.min(Math.max(x0 + dx, w / 2), box.w - w / 2),
        y: Math.min(Math.max(y0 + dy, TALL / 2), box.h - TALL / 2),
      }
      if (w <= box.w && !placed.some((other) => touch(name, other))) {
        placed.push(name)
        break
      }
    }
  }
  return placed
}
