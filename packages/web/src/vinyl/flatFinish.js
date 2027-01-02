// Small records and the no-WebGL fallback share the published light. At this
// scale individual turns are below a pixel. Only real track boundaries belong
// above the surface, and only the centre paper moves under the stationary light.
export function flatFinish(style) {
  if (!style) return {}
  const { black, sheen, reflection, lightAngle, labelLight, rim, spin, ambient, key } = style
  const base = 17 * Math.sqrt(black * ambient)
  const beam = Math.sqrt(key) * (48 * sheen + 22 * reflection)
  const grey = value => {
    const level = Math.min(255, Math.round(value))
    return 'rgb(' + level + ', ' + level + ', ' + level + ')'
  }
  const shade = grey(base)
  const peak = grey(base + beam)
  const fill = grey(base + beam * .33)
  // The key strip points to (-.72, .92) before rotation in the lacquer shader.
  // CSS starts at twelve o'clock and the first peak is 45 degrees into the ramp.
  const start = -Math.atan2(.72, .92) * 180 / Math.PI - lightAngle - 45
  return {
    '--record-light': 'conic-gradient(from ' + start + 'deg, ' +
      [shade, peak, shade, fill, shade, peak, shade, fill, shade].join(', ') + ')',
    '--record-edge': 'rgba(255,255,255,' + Math.min(.9, rim * .5) + ')',
    '--record-paper': Math.pow(labelLight, 1 / 2.2),
    '--vinyl-spin': (spin > 0 ? 60 / spin : 0) + 's',
  }
}
