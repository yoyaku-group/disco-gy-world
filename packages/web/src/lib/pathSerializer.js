/**
 * The code of a shared walk, as carried by /#path=.
 *
 * Text form: title|description|stop1:note1,stop2,...  then base64url, so that no
 * messaging app has to escape a character of it. Codes written in plain base64 by
 * earlier versions are still read.
 *
 * Whoever makes a link chooses what it holds: the site never prints a title or a
 * note that it reads here (panels/walks.js only takes the references).
 */

const SEPARATOR = '|'
const WAYPOINT_SEP = ','
const NOTE_SEP = ':'
const LONGEST = 4000 // characters of a code
const MOST_STOPS = 40

const toUrl = (base64) => base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromUrl = (code) => code.replace(/-/g, '+').replace(/_/g, '/')

/**
 * @param {{ title: string, description: string, waypoints: Array<{ slug: string, note: string }> }} path
 * @returns {string} base64url code
 */
export function serializePath(path) {
  const waypointStr = path.waypoints
    .map(w => {
      const note = (w.note || '').replace(/[|,:]/g, ' ').trim()
      return note ? `${w.slug}${NOTE_SEP}${note}` : w.slug
    })
    .join(WAYPOINT_SEP)

  const title = (path.title || '').replace(/\|/g, ' ').trim()
  const desc = (path.description || '').replace(/\|/g, ' ').trim()
  const raw = `${title}${SEPARATOR}${desc}${SEPARATOR}${waypointStr}`

  const bytes = new TextEncoder().encode(raw)
  const binary = Array.from(bytes, b => String.fromCharCode(b)).join('')
  return toUrl(btoa(binary))
}

/**
 * @param {string} encoded as found after "#path=", escaped or not
 * @returns {{ title: string, description: string, waypoints: Array<{ slug: string, note: string }> } | null}
 */
export function deserializePath(encoded) {
  try {
    const code = decodeURIComponent(encoded)
    if (code.length > LONGEST) return null
    const binary = atob(fromUrl(code))
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0))
    const raw = new TextDecoder().decode(bytes)
    const [title, description, waypointStr] = raw.split(SEPARATOR)

    if (!waypointStr) return null

    const waypoints = waypointStr.split(WAYPOINT_SEP).map(w => {
      const idx = w.indexOf(NOTE_SEP)
      if (idx === -1) return { slug: w, note: '' }
      return { slug: w.substring(0, idx), note: w.substring(idx + 1) }
    }).filter(w => w.slug).slice(0, MOST_STOPS)

    if (waypoints.length === 0) return null

    return { title: title || '', description: description || '', waypoints }
  } catch {
    return null
  }
}
