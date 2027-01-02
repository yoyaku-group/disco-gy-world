import { labelKey } from './pressing'

// No privately approved finish is available in a standalone checkout.
const original = { revision: 0, style: null }
export function publishedStyle() { return original }
export function followPublishedStyle() { return () => {} }
export function compactFinish() { return null }

// Open builds run without a private package checkout. Keep the same silent
// viewer interface and render the physical disc from Three primitives.
export async function applyViewerPayload(viewer, payload) {
  const labels = {}
  for (const side of 'ABCDEFGH') {
    labels[labelKey(side)] = payload.assets?.['label_' + side.toLowerCase()] ?? null
  }
  viewer.loadAssets(labels)
  viewer.loadGrooves?.(payload.tracklist)
}

export function createVinylRecordGeometry(THREE, { thickness }) {
  const faceA = new THREE.RingGeometry(.024, 1, 128)
  const rim = new THREE.CylinderGeometry(1, 1, thickness, 128, 1, true)
  rim.rotateX(Math.PI / 2)
  rim.translate(0, 0, -thickness / 2)
  return { faceA, rim, dispose() { faceA.dispose(); rim.dispose() } }
}
