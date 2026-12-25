/** Can this browser draw the map? A page may hold only a few WebGL contexts: this one is given back at once. */
export function canDraw() {
  const gl = document.createElement('canvas').getContext('webgl2')
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  return !!gl
}
