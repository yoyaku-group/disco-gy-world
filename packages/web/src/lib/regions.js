// Owner: lot 4 (views3d). Where names may stand in the Genres view. A hill on screen is
// { family, x, y, r }: the middle of its drawing and how far it reaches, in pixels.

// Math.sqrt: these run for every name of every picture, and Math.hypot is much slower.
const gap = (x, y, hill) => Math.sqrt((hill.x - x) ** 2 + (hill.y - y) ** 2) - hill.r

/** How far the nearest of these hills is. */
function nearestGap(x, y, hills) {
  let best = Infinity
  for (const hill of hills) best = Math.min(best, gap(x, y, hill))
  return best
}

/** A long name takes two lines, broken after "&" or a comma. */
export function twoLines(name) {
  const at = name.length > 14 ? Math.max(name.indexOf('& '), name.indexOf(', ')) : -1
  return at < 0 ? [name] : [name.slice(0, at + 1).trim(), name.slice(at + 2)]
}

/** [x, y, 0, cost] spots for a family name, the middle of its hills first. */
export function regionSpots(family, hills) {
  const own = hills.filter((h) => h.family === family)
  if (!own.length) return []
  const others = hills.filter((h) => h.family !== family)
  const middle = [own.reduce((s, h) => s + h.x, 0) / own.length, own.reduce((s, h) => s + h.y, 0) / own.length]
  const points = [middle]
  for (const reach of [28, 56, 84, 112, 140, 170]) {
    for (let i = 0; i < 8; i++) points.push([middle[0] + Math.cos(i * Math.PI / 4) * reach * 1.4, middle[1] + Math.sin(i * Math.PI / 4) * reach])
  }
  for (const h of own) {
    for (const [dx, dy] of [[0, 0], [0, -h.r - 14], [0, h.r + 14], [-h.r - 40, 0], [h.r + 40, 0]]) points.push([h.x + dx, h.y + dy])
  }
  // Not where it would read as the name of the neighbours. The cheapest spots first.
  return points
    .filter(([x, y]) => {
      const reach = nearestGap(x, y, own) - 14
      return !others.some((h) => gap(x, y, h) < reach)
    })
    .map(([x, y]) => [x, y, 0, Math.sqrt((x - middle[0]) ** 2 + (y - middle[1]) ** 2) * 30])
    .sort((a, b) => a[3] - b[3])
}

/** Other places for the name of a hill without stock: above, under, beside. Only those
 * where the name still stands nearer to its own hill than to any other. */
export function hillSpots(hill, hills) {
  const [w, h] = [hill.r * 0.85, hill.r * 0.7]
  return [
    [hill.x, hill.y - h - 7, 0], [hill.x, hill.y + h + 8, 0], [hill.x + w, hill.y, 1], [hill.x - w, hill.y, -1],
    [hill.x + w * 0.6, hill.y - h, 1], [hill.x - w * 0.6, hill.y - h, -1],
    [hill.x + w * 0.6, hill.y + h, 1], [hill.x - w * 0.6, hill.y + h, -1],
    [hill.x, hill.y, 0],
  ].filter(([x, y, side]) => {
    const cx = x + side * 30
    return hills.every((other) => other === hill || gap(cx, y, hill) <= gap(cx, y, other) + 6)
  })
}
