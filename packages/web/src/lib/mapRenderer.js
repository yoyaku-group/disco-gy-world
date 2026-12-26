// Owner: lot 4 (views3d). The WebGL renderer of a scene: one canvas, drawn on demand.
import { WebGLRenderer } from 'three'
import { LITE } from './deviceTier'

/** Sharp enough for the eye, and no more: a phone has a third of the pixels to fill at 1.5. */
export const pixelRatio = () => Math.min(window.devicePixelRatio || 1, LITE ? 1.5 : 2)

/** Throws where no context can be made. Nothing runs by itself: every frame is asked for. */
export function createRenderer(host) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true })
  renderer.setPixelRatio(pixelRatio())
  host.appendChild(renderer.domElement)
  return renderer
}
