// What our own music data knows of an artist or a label: GET /api/artists|labels/{name}/releases.

import patientFetch from '../lib/patientFetch'

const LIMIT = 6000
const ROUTES = { artist: 'artists', label: 'labels' }
const YOUTUBE = /(?:youtu\.be\/|[?&]v=|\/embed\/)([\w-]{11})(?![\w-])/

const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b).trim().toLowerCase()

const trackOf = (row) => ({
  artist: row.artist ?? '',
  title: row.title ?? '',
  label: row.label ?? '',
  year: row.year || null,
  discogsId: row.discogs_id ?? null,
  video: row.youtube_url?.match(YOUTUBE)?.[1] ?? null,
  why: null,
})

/**
 * The releases of an artist or a label (kind 'artist'|'label') as `tracks`, the shape
 * of genres.json records, exact name only. The route also answers with names that only
 * contain the words: those rows are left out. Resolves to [] when nothing can be read.
 */
export async function releasesOf(kind, name, { signal } = {}) {
  const route = ROUTES[kind]
  if (!route || !String(name ?? '').trim()) return []
  const given = new AbortController()
  const cancel = () => given.abort()
  const timer = setTimeout(cancel, LIMIT)
  signal?.addEventListener('abort', cancel)
  try {
    const response = await patientFetch(`/api/${route}/${encodeURIComponent(name)}/releases?limit=200`, {
      signal: given.signal,
    })
    if (!response.ok) return []
    const { releases } = await response.json()
    return releases.filter((row) => same(row[kind], name)).map(trackOf)
  } catch {
    return []
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}
