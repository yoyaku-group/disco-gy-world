/** What was touched answers first: `run` comes once the next frame is on screen. */
const afterPaint = (run) => requestAnimationFrame(() => setTimeout(run))

// Give a WebGL context back to the browser at once instead of waiting for the
// garbage collector. renderer.dispose() alone frees what three.js knows about,
// but it keeps the context: the browser then holds the drawing buffer too.
export function releaseRenderer(renderer) {
  if (!renderer) return
  renderer.setAnimationLoop?.(null)
  renderer.renderLists?.dispose()
  renderer.dispose()
  const canvas = renderer.domElement
  canvas.remove()
  // The browser ends every drawing under way before it takes a context back: on a slow
  // device the tap that changes the view stayed without an answer meanwhile.
  afterPaint(() => {
    renderer.forceContextLoss?.()
    canvas.width = canvas.height = 0
  })
}

export function treeOf(root) {
  const list = []
  root?.traverse((o) => list.push(o))
  return list
}

// Free every geometry, material and texture of these objects. Shared ones
// (module-level geometries, the label atlas) must go too: each renderer leaves a
// 'dispose' listener on them, and that listener keeps the dead renderer in
// memory. They are uploaded again by the next renderer that draws them.
// That includes textures only three.js knows about, such as the lighting table
// of MeshStandardMaterial: they are found through the renderer's own uniforms.
export function disposeObjects(list, renderer) {
  for (const o of list) {
    o.geometry?.dispose()
    o.textRenderInfo?.sdfTexture?.dispose()
    for (const m of [].concat(o.material || [])) {
      for (const v of Object.values(m)) if (v?.isTexture) v.dispose()
      for (const u of Object.values(renderer?.properties?.get(m).uniforms || m.uniforms || {})) if (u?.value?.isTexture) u.value.dispose()
      m.dispose()
    }
    if (o.isInstancedMesh) o.dispose()
  }
}

export const disposeTree = (root, renderer) => disposeObjects(treeOf(root), renderer)
