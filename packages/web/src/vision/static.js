import { flatLinks } from './playback'

// The open distribution works without the shared workshop. This adapter can
// present a flat jacket / disc and a track list. It never asserts a side.
export function projectDiscogsEdition(raw) {
  if (raw?.schema !== '3discogs/v1' || !Number.isSafeInteger(raw.release_id) || raw.release_id < 1) return null
  const scans = raw.images || []
  const label = scans.find(s => s.role === 'label')
  const cover = scans.find(s => ['sleeve_front', 'die_cut'].includes(s.role))
  const physical = raw.format === 'Vinyl'
  const hasObject = physical && raw.disc_count > 0
  const clips = new Map()
  for (const clip of raw.videos || []) {
    if (/^[\w-]{11}$/.test(clip.id) && !clips.has(clip.id)) clips.set(clip.id, clip)
  }
  const tracks = (raw.tracklist || []).map((t, i) => ({ ...t, edition_track_id: String(i), printed: t.position }))
  return {
    id: raw.release_id, artist: raw.artist, title: raw.title, catalogue: raw.catno,
    physical, format: raw.diameter, sides: [], videos: [...clips.values()], scans,
    payload: hasObject ? { disc_count: raw.disc_count, assets: { cover_front: cover?.src } } : null,
    tracks, ...(hasObject && flatLinks(tracks, raw)),
    miniature: raw.miniature || { disc: .95, label: .346, spindle: .024 },
    display: label ? [{ scan: label, confidence: 'presentation' }] : [],
    gallery: hasObject ? scans.filter(s => s !== cover && s !== label) : scans,
  }
}

export const mountDiscogsViewer = null
