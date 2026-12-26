// Owner: lot 3 (player). The tracks of our selection (shape of genres.json records).
import useStore from '../stores/useStore'

/** The same track: a reload hands back a copy, so the object does not say it. */
export const sameTrack = (a, b) =>
  !!a && !!b && a.video === b.video && a.artist === b.artist && a.title === b.title

/** The track of our selection that stands in front of the visitor, or null. */
export function frontTrack({ stop, page, index }) {
  if (page || !stop?.sel) return null
  return stop.tracks[index - stop.skus.length] ?? null
}

/** The genre a track is listed under: the open place first. */
export function genreOf(track) {
  const { stop, details } = useStore.getState()
  const listed = (slug) => details?.genres[slug]?.records.some((r) => sameTrack(r, track))
  if (stop?.kind === 'genre' && listed(stop.id)) return stop.id
  return Object.keys(details?.genres ?? {}).find(listed) ?? (stop?.kind === 'genre' ? stop.id : null)
}
