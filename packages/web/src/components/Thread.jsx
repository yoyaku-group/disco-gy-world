// Owner: lot 4 (views3d). The way walked (solid), the next stops (dashed), the routes
// of a city, the ring around the open place, and what aims at the middle for the keys.

/**
 * A thread through screen points. `arched`: each leg rises like a jump between two hills;
 * otherwise the points are followed as they are (a route already bent around a globe).
 * A null point breaks the line (out of sight, behind the globe).
 */
export function paintThread(ctx, points, { colour, paper, dashed, arched = true, dots = false }) {
  ctx.strokeStyle = colour
  ctx.lineWidth = dashed ? 2 : 3
  ctx.lineCap = 'round'
  ctx.setLineDash(dashed ? [2, 7] : [])
  ctx.beginPath()
  let from = null
  for (const point of points) {
    if (point && !from) ctx.moveTo(point.x, point.y)
    else if (point && arched) {
      const lift = Math.hypot(point.x - from.x, point.y - from.y) * 0.28 + 8
      ctx.quadraticCurveTo((point.x + from.x) / 2, (point.y + from.y) / 2 - lift, point.x, point.y)
    } else if (point) ctx.lineTo(point.x, point.y)
    from = point
  }
  ctx.stroke()
  ctx.setLineDash([])
  if (!dots) return
  for (const point of points) {
    if (!point) continue
    paintDot(ctx, { ...point, r: 5.5, fill: paper, line: colour, width: 3 })
  }
}

export function paintDot(ctx, { x, y, r, fill, line, width }) {
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = line
  ctx.lineWidth = width
  ctx.stroke()
}

export function paintRing(ctx, points, colour) {
  ctx.strokeStyle = colour
  ctx.lineWidth = 3
  ctx.beginPath()
  let drawing = false
  for (const point of [...points, points[0]]) {
    if (point) ctx[drawing ? 'lineTo' : 'moveTo'](point.x, point.y)
    drawing = !!point
  }
  ctx.stroke()
}

export function paintAim(ctx, { x, y }, colour) {
  ctx.strokeStyle = colour
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(x, y, 26, 0, Math.PI * 2)
  ctx.moveTo(x - 34, y)
  ctx.lineTo(x - 20, y)
  ctx.moveTo(x + 20, y)
  ctx.lineTo(x + 34, y)
  ctx.stroke()
}
