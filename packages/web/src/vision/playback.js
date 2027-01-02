// Only an explicit clip link can start a cut. Pressing order is irrelevant
// to the order in which the contributor attached videos to the release.
export function listeningCut(item, { track, side } = {}) {
  const cut = item.tracks.find(row =>
    (!track || row.edition_track_id === track) &&
    (!side || row.position?.[0] === side) && item.trackVideos?.[row.edition_track_id])
  return cut ? { cut, clip: item.trackVideos[cut.edition_track_id] } : null
}

// The open build has no physical projector. It can still consume the same
// explicit links for the track list, never deriving an image side or a mix.
export function flatLinks(tracks, raw) {
  const trackVideos = {}, suggestedTrackVideos = {}
  const links = tracks.flatMap(t => [t.video_id, t.suggested_video_id])
  const slot = t => /^[A-H]$/.test(t.position) ? t.position + '1' : t.position
  for (const track of tracks) {
    const id = track.video_id || track.suggested_video_id
    if (!id || !/^[\w-]{11}$/.test(id) || links.filter(x => x === id).length !== 1) continue
    if (track.video_id && track.suggested_video_id) continue
    if (!/^[A-H](?:[1-9][0-9]?)?$/.test(track.position) ||
      tracks.filter(t => slot(t) === slot(track)).length !== 1) continue
    const matches = (raw.videos || []).filter(v => v.id === id)
    if (matches.length !== 1) continue
    const group = track.video_id ? trackVideos : suggestedTrackVideos
    group[track.edition_track_id] = matches[0]
  }
  return { trackVideos, suggestedTrackVideos }
}

// A suggested link stays explicitly secondary, never eligible for a groove.
export function extrasOf(item) {
  const listed = new Set([item.trackVideos, item.suggestedTrackVideos]
    .flatMap(group => Object.values(group || {}).map(clip => clip.id)))
  return item.videos.filter(clip => !listed.has(clip.id))
}
