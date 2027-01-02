import { labelKey } from './pressing'

// Standalone builds use the same physical track and artwork data.
export async function applyViewerPayload(viewer, payload) {
  const labels = {}
  for (const side of 'ABCDEFGH') {
    labels[labelKey(side)] = payload.assets?.['label_' + side.toLowerCase()] ?? null
  }
  viewer.loadAssets(labels)
  viewer.loadGrooves?.(payload.tracklist)
}
