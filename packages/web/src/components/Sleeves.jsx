// Owner: lot 4 (views3d). The plain sleeve that stands on a hill or a land with stock:
// white paper, and the label of its record seen through the hole.
// (The covers of the shop may only be drawn into a canvas by the shop's own site.)

export function paintSleeve(ctx, { x, y, s, tint }, colours) {
  ctx.fillStyle = 'rgba(21, 32, 30, .22)'
  ctx.fillRect(x - s / 2 + 2, y - s + 3, s, s)
  ctx.fillStyle = colours.paper
  ctx.fillRect(x - s / 2, y - s, s, s)
  ctx.strokeStyle = 'rgba(21, 32, 30, .28)'
  ctx.lineWidth = 1
  ctx.strokeRect(x - s / 2 + 0.5, y - s + 0.5, s - 1, s - 1)
  for (const [radius, fill] of [[0.34, colours.ink], [0.25, tint], [0.045, colours.paper]]) {
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.arc(x, y - s / 2, s * radius, 0, Math.PI * 2)
    ctx.fill()
  }
}
