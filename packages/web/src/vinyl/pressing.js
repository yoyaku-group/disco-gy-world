// Groove positions describe a physical pressing. Indexes into the player's shorter
// list of authorized clips are never physical positions.
export const isVinyl = (format) => /(?:^|[^0-9])(?:7|10|12)\s*(?:"|″|”|''|inch)|\bvinyl\b|(?:^|\d|x|\s)lp\b/i.test(format ?? '')

/** The shop shows this record as a flat photo, a supplier's mock-up for example: never a disc beside it. */
export const isFlat = ({ viewer_state, render_mode }) => [viewer_state, render_mode].includes('still_image')

// How much of the side of its sleeve a label of 100 mm takes: the shares of the shop's own drawing.
const LABEL = { 7: .5564, 10: .3907, 12: .3444 }
const percent = (part) => `${part * 100}%`

/** What the shop shows as the sleeve instead of the picture of the lists: a photo, or a label in plain paper. */
export function sleeveOf({ assets, display_sleeve: paper, disc_format }) {
  const photo = assets?.still ?? assets?.cover_front
  if (photo || !paper) return { src: photo }
  const label = LABEL[disc_format] ?? LABEL[12]
  const { cx, cy, d } = paper.holes_spec ?? { cx: .5, cy: .5, d: label }
  // A front without a hole: one that is smaller than nothing.
  const hole = ['one', 'two'].includes(paper.holes_mode) ? d : -1
  return {
    src: assets.label_a, paper: paper.sleeve_colour,
    style: { '--label': percent(label), '--x': percent(cx), '--y': percent(cy), '--d': percent(hole) },
  }
}

// Only infer a position from a numbered prefix. A title can start with "A".
const position = /^([A-H]\d{1,2})(?:\s+|$)/i

function clipRow(track, k, artists) {
  const match = position.exec(track.title)
  return {
    ...track, k, artists, position: match?.[1].toUpperCase(),
    title: match ? track.title.slice(match[0].length) : track.title,
  }
}

// Printed titles may include the artist credit or differ in case.
function name(title) {
  const clean = title.trim().toLowerCase().replace(/\s+/g, ' ')
  return /^(?:[a-z] ){2,}[a-z]$/.test(clean) ? clean.replaceAll(' ', '') : clean
}
function sameTitle(left, right) {
  if (!left.title || !right.title) return true
  const a = name(left.title)
  const b = name(right.title)
  const artists = left.artists ?? right.artists ?? []
  // On compilations only the printed track may carry its artist.
  if (artists[0] === 'Various Artists') {
    const [printed, clip] = left.k == null ? [a, b] : [b, a]
    if (printed.endsWith(' - ' + clip)) return true
  }
  return a === b || artists.some((artist) =>
    a === name(artist) + ' - ' + b || b === name(artist) + ' - ' + a)
}

// A side with one track can be printed as either A or A1.
const canonical = (pos) => pos && pos[0] + Number(pos.slice(1) || '1')

function singleSide(physical, clip) {
  return !clip.position && physical.solo && /^[A-H]1$/.test(canonical(physical.position)) && physical.title && clip.title &&
    name(clip.title) === name(physical.position[0] + ' ' + physical.title)
}

function score(a, b) {
  const edition = a.edition_track_id && b.edition_track_id
  const recording = a.track_id && b.track_id
  if (edition && String(a.edition_track_id) !== String(b.edition_track_id)) return 0
  if (recording && String(a.track_id) !== String(b.track_id)) return 0
  if (edition) return 3
  if (recording) return 2
  // A single letter is only a side when the edition also confirms the title.
  if (singleSide(a, b)) return 1
  if (singleSide(b, a)) return 1
  return a.position && canonical(a.position) === canonical(b.position) && sameTitle(a, b) ? 1 : 0
}

// Exact identity outranks a coincidentally matching side number. Resolve
// both directions so an ambiguous label can never select another recording.
function sharedKey(a, b) {
  return ['edition_track_id', 'track_id'].some((key) =>
    a[key] && b[key] && String(a[key]) === String(b[key]))
}

function best(row, candidates) {
  const ranks = candidates.map((other) => score(row, other))
  const max = Math.max(0, ...ranks)
  // Never downgrade contradictory evidence to a title/position guess.
  if (max < 3 && row.edition_track_id && candidates.some((other) =>
    other.edition_track_id && String(other.edition_track_id) === String(row.edition_track_id))) return null
  if (max === 1 && candidates.some((other) => sharedKey(row, other))) return null
  const i = ranks.indexOf(max)
  return max && i === ranks.lastIndexOf(max) ? candidates[i] : null
}

export function sidesOf(tracks = [], clips = [], assets, artists = [], discs = 4) {
  const playable = clips.map((track, k) => clipRow(track, k, artists))
  // Older payloads can omit a side. Only supplement a missing position
  // when the clip has no physical counterpart or conflicting identity.
  const missing = playable.filter((clip) =>
    clip.position && clip.position.charCodeAt(0) - 65 < discs * 2 &&
    playable.filter((other) => canonical(other.position) === canonical(clip.position)).length === 1 &&
    !tracks.some((row) => canonical(row.position) === canonical(clip.position) || sharedKey(row, clip)))
  const combined = [...tracks, ...missing]
  const rows = combined.map((row, i) => ({
    ...row, printed: i < tracks.length, solo: combined.filter((item) => item.position?.[0] === row.position?.[0]).length === 1,
  }))
  const sides = {}
  for (const row of rows) {
    if (!/^[A-H]\d{0,2}$/.test(row.position)) continue
    const side = row.position[0]
    const candidate = best(row, playable)
    const clip = candidate && best(candidate, rows) === row ? candidate : null
    sides[side] ??= []
    const title = clip?.position ? clip.title : row.title
    // Weight the cut using pressing metadata only. Excerpt lengths would
    // assign misleading grooves to tracks without a preview.
    const duration = row.duration_sec ?? row.duration ?? row.dur
    const band = { position: row.position, title: title || row.title || clip?.title, k: clip?.k }
    if (row.printed && duration != null) band.duration = duration
    sides[side].push(band)
  }
  for (const list of Object.values(sides)) {
    list.sort((a, b) => Number(a.position.slice(1)) - Number(b.position.slice(1)))
  }
  // Label scans can exist without any known groove positions.
  for (const side of 'ABCDEFGH') {
    if (labelOf(assets, side)) sides[side] ??= []
  }
  return sides
}

// Keep authorized extras accessible by title, outside the physical side.
export function unplaced(sides, clips = []) {
  const placed = new Set(Object.values(sides).flat().map((row) => row.k))
  return clips.flatMap(({ title }, k) => placed.has(k) ? [] : [{ title, k }])
}

export function faceOf(sides, k) {
  return Object.keys(sides).find((side) => sides[side].some((row) => row.k === k && k >= 0))
}

const labelKeys = ['labelA', 'labelB', 'disc2LabelA', 'disc2LabelB', 'disc3LabelA', 'disc3LabelB', 'disc4LabelA', 'disc4LabelB']
export const labelKey = (side) => labelKeys[side.charCodeAt(0) - 65]
export const labelOf = (assets, side) => assets?.[labelKey(side)]

// Adapt the shop's silent payload to the same interactive scene as the
// archive. Only physical tracks get a raycast target. The playback index
// comes from the independently matched sides, never from array order.
export function sceneOf(edition) {
  if (!edition?.payload || !edition.verified || edition.flat) return null
  const tracks = (edition.tracks || []).filter(t => /^[A-H]\d{0,2}$/.test(t.position))
    .map((track, i) => ({ ...track, edition_track_id: String(track.edition_track_id || 'slot-' + i) }))
  const count = Number(edition.discs ?? 1)
  if (!Number.isInteger(count) || count < 1 || count > 4) return null
  const sides = 'ABCDEFGH'.slice(0, count * 2).split('')
  if (tracks.some(t => !sides.includes(t.position[0]))) return null
  if (new Set(tracks.map(t => canonical(t.position))).size !== tracks.length ||
      new Set(tracks.map(t => t.edition_track_id)).size !== tracks.length) return null
  // The scene computes multi-disc bounds before applying its payload. The
  // older endpoint can omit render_mode even for a verified pressing.
  const assets = edition.payload.assets || {}
  const mode = edition.payload.render_mode || (assets.cover_front ? 'sleeve_and_disc' : 'disc_only')
  return {
    id: 'shop-' + edition.sku, format: edition.format || '12', sides,
    scans: [], display: [], tracks,
    payload: { ...edition.payload, assets, render_mode: mode, disc_count: count, tracklist: tracks },
  }
}
