// Groove positions describe a physical pressing. Indexes into the player's shorter
// list of authorized clips are never physical positions.
export const isVinyl = (format) => /(?:^|[^0-9])(?:7|10|12)\s*(?:"|″|”|''|inch)|\bvinyl\b|(?:^|\d|x|\s)lp\b/i.test(format ?? '')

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
const name = (title) => title.trim().toLowerCase().replace(/\s+/g, ' ')
function sameTitle(left, right) {
  if (!left.title || !right.title) return true
  const a = name(left.title)
  const b = name(right.title)
  return a === b || (left.artists ?? right.artists ?? []).some((artist) =>
    a === name(artist) + ' - ' + b || b === name(artist) + ' - ' + a)
}

// A side with one track can be printed as either A or A1.
const canonical = (pos) => pos && pos[0] + Number(pos.slice(1) || '1')

function score(a, b) {
  const edition = a.edition_track_id && b.edition_track_id
  const recording = a.track_id && b.track_id
  if (edition && String(a.edition_track_id) !== String(b.edition_track_id)) return 0
  if (recording && String(a.track_id) !== String(b.track_id)) return 0
  if (edition) return 3
  if (recording) return 2
  // A single letter is only a side when the edition also confirms the title.
  if (!b.position && /^[A-H]$/.test(a.position) && a.title && b.title && name(b.title) === name(a.position + ' ' + a.title)) return 1
  if (!a.position && /^[A-H]$/.test(b.position) && b.title && a.title && name(a.title) === name(b.position + ' ' + b.title)) return 1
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

export function sidesOf(tracks = [], clips = [], assets, artists = []) {
  const playable = clips.map((track, k) => clipRow(track, k, artists))
  // Older payloads can omit a side. Only supplement a missing position
  // when the clip has no physical counterpart or conflicting identity.
  const missing = playable.filter((clip) =>
    clip.position && playable.filter((other) => canonical(other.position) === canonical(clip.position)).length === 1 &&
    !tracks.some((row) => canonical(row.position) === canonical(clip.position) || sharedKey(row, clip)))
  const rows = [...tracks, ...missing]
  const sides = {}
  for (const row of rows) {
    if (!/^[A-H]\d{0,2}$/.test(row.position)) continue
    const side = row.position[0]
    const candidate = best(row, playable)
    const clip = candidate && best(candidate, rows) === row ? candidate : null
    sides[side] ??= []
    const title = clip?.position ? clip.title : row.title
    sides[side].push({ position: row.position, title: title || row.title || clip?.title, k: clip?.k })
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
