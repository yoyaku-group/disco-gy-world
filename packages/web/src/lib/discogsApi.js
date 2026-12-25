/**
 * Discogs public API client — no OAuth needed for public collections.
 *
 * Fetches collection + wantlist, computes taste profile client-side,
 * caches everything in localStorage.
 */

const DISCOGS_API = 'https://api.discogs.com'
const USER_AGENT = 'DiscoWorld/1.0 +https://github.com/discoworld/discoworld'
const CACHE_KEY = 'discoworld-discogs-cache'
const CACHE_TTL = 3600 * 1000 // 1 hour

// Rate limiter: Discogs allows 25 req/min for unauthenticated
let lastRequestTime = 0
const MIN_INTERVAL = 2500 // ~24 req/min with margin

async function rateLimitedFetch(url) {
  const now = Date.now()
  const wait = Math.max(0, MIN_INTERVAL - (now - lastRequestTime))
  if (wait > 0) await new Promise(r => setTimeout(r, wait))
  lastRequestTime = Date.now()

  const res = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
    },
  })

  if (res.status === 404) throw new Error('USER_NOT_FOUND')
  if (res.status === 403) throw new Error('COLLECTION_PRIVATE')
  if (res.status === 429) {
    // Rate limited — wait and retry once
    await new Promise(r => setTimeout(r, 5000))
    return fetch(url, { headers: { 'User-Agent': USER_AGENT } })
  }
  if (!res.ok) throw new Error(`Discogs API error: ${res.status}`)
  return res
}

/**
 * Fetch all pages of a user's collection with progress callback.
 * @param {string} username
 * @param {(loaded: number, total: number) => void} onProgress
 * @returns {Promise<Array>} releases
 */
export async function fetchCollection(username, onProgress) {
  const allReleases = []

  // First page to get total
  const firstUrl = `${DISCOGS_API}/users/${encodeURIComponent(username)}/collection/folders/0/releases?page=1&per_page=100&sort=added&sort_order=desc`
  const firstRes = await rateLimitedFetch(firstUrl)
  const firstData = await firstRes.json()

  const pagination = firstData.pagination || {}
  const totalPages = pagination.pages || 1
  const totalItems = pagination.items || 0
  const releases = firstData.releases || []
  allReleases.push(...releases)
  onProgress?.(allReleases.length, totalItems)

  for (let p = 2; p <= totalPages; p++) {
    const url = `${DISCOGS_API}/users/${encodeURIComponent(username)}/collection/folders/0/releases?page=${p}&per_page=100&sort=added&sort_order=desc`
    const res = await rateLimitedFetch(url)
    const data = await res.json()
    allReleases.push(...(data.releases || []))
    onProgress?.(allReleases.length, totalItems)
  }

  return allReleases
}

/**
 * Fetch all pages of a user's wantlist (may fail if private).
 */
export async function fetchWantlist(username, onProgress) {
  const allWants = []

  try {
    const firstUrl = `${DISCOGS_API}/users/${encodeURIComponent(username)}/wants?page=1&per_page=100`
    const firstRes = await rateLimitedFetch(firstUrl)
    const firstData = await firstRes.json()

    const pagination = firstData.pagination || {}
    const totalPages = pagination.pages || 1
    const totalItems = pagination.items || 0
    allWants.push(...(firstData.wants || []))
    onProgress?.(allWants.length, totalItems)

    for (let p = 2; p <= totalPages; p++) {
      const url = `${DISCOGS_API}/users/${encodeURIComponent(username)}/wants?page=${p}&per_page=100`
      const res = await rateLimitedFetch(url)
      const data = await res.json()
      allWants.push(...(data.wants || []))
      onProgress?.(allWants.length, totalItems)
    }
  } catch {
    // Wantlist may be private — not fatal
  }

  return allWants
}

/**
 * Parse a Discogs release into a normalized object.
 */
function parseRelease(rel, source = 'collection') {
  const basic = rel.basic_information || {}
  return {
    id: rel.id || basic.id,
    title: basic.title || 'Unknown',
    artists: (basic.artists || []).map(a => a.name).join(', ') || 'Unknown',
    year: basic.year || 0,
    genres: basic.genres || [],
    styles: basic.styles || [],
    labels: (basic.labels || []).map(l => l.name),
    formats: (basic.formats || []).map(f => f.name),
    thumb: basic.thumb || '',
    cover: basic.cover_image || '',
    rating: rel.rating || 0,
    dateAdded: rel.date_added || '',
    // Discogs community stats for rarity
    haveCount: basic.community?.have || 0,
    wantCount: basic.community?.want || 0,
    source,
  }
}

/**
 * Compute Shannon entropy (normalized 0-10).
 */
function shannonDiversity(counts) {
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  if (total === 0) return 0
  const n = Object.keys(counts).length
  if (n <= 1) return 0

  let entropy = 0
  for (const count of Object.values(counts)) {
    if (count > 0) {
      const p = count / total
      entropy -= p * Math.log2(p)
    }
  }
  const maxEntropy = Math.log2(n)
  return maxEntropy > 0 ? Math.round((entropy / maxEntropy) * 100) / 10 : 0
}

/**
 * Compute a full taste profile from parsed releases.
 */
export function computeTasteProfile(username, releases, wantlistReleases = []) {
  const genreCounts = {}
  const styleCounts = {}
  const labelCounts = {}
  const yearCounts = {}
  const decadeCounts = {}
  let rareCount = 0

  for (const rel of releases) {
    // Genres
    for (const g of rel.genres) {
      genreCounts[g] = (genreCounts[g] || 0) + 1
    }
    // Styles (more specific)
    for (const s of rel.styles) {
      styleCounts[s] = (styleCounts[s] || 0) + 1
    }
    // Labels
    for (const l of rel.labels) {
      labelCounts[l] = (labelCounts[l] || 0) + 1
    }
    // Years
    if (rel.year > 0) {
      yearCounts[rel.year] = (yearCounts[rel.year] || 0) + 1
      const decade = `${Math.floor(rel.year / 10) * 10}s`
      decadeCounts[decade] = (decadeCounts[decade] || 0) + 1
    }
    // Rarity: if want/have ratio > 1.5, it's rare
    if (rel.haveCount > 0 && rel.wantCount / rel.haveCount > 1.5) {
      rareCount++
    }
  }

  const totalReleases = releases.length

  // Sort genres by count, compute percentages
  const sortedGenres = Object.entries(genreCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({
      name,
      count,
      pct: Math.round((count / totalReleases) * 1000) / 10,
    }))

  // Sort styles by count (top 15)
  const sortedStyles = Object.entries(styleCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([name, count]) => ({
      name,
      count,
      pct: Math.round((count / totalReleases) * 1000) / 10,
    }))

  // Sort decades
  const sortedDecades = Object.entries(decadeCounts)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([decade, count]) => ({
      decade,
      count,
      pct: Math.round((count / totalReleases) * 1000) / 10,
    }))

  // Top labels
  const topLabels = Object.entries(labelCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([name, count]) => ({ name, count }))

  // Diversity score (Shannon entropy on styles — more granular than genres)
  const diversityScore = shannonDiversity(styleCounts)

  // Rarity score (percentage of rare releases)
  const rarityScore = totalReleases > 0 ? Math.round((rareCount / totalReleases) * 100) : 0

  // Gap analysis: find genres adjacent to owned styles but not in collection
  const ownedGenres = new Set(Object.keys(genreCounts))
  const ownedStyles = new Set(Object.keys(styleCounts))
  const gaps = computeGaps(ownedGenres, ownedStyles, sortedGenres, sortedStyles)

  return {
    username,
    total_releases: totalReleases,
    wantlist_count: wantlistReleases.length,
    diversity_score: diversityScore,
    rarity_score: rarityScore,
    genres: sortedGenres,
    styles: sortedStyles,
    decades: sortedDecades,
    top_labels: topLabels,
    gaps,
    // Raw data for map overlay
    genreCounts,
    styleCounts,
    yearCounts,
  }
}

/**
 * Genre adjacency map for gap analysis.
 * Maps genre -> related genres that a collector might explore next.
 */
const GENRE_ADJACENCY = {
  'Electronic': ['Ambient', 'Experimental', 'Synth-pop'],
  'Techno': ['Acid', 'Electro', 'Industrial', 'EBM', 'Minimal'],
  'House': ['Deep House', 'Garage House', 'Disco', 'Boogie'],
  'Ambient': ['New Age', 'Downtempo', 'Drone', 'Field Recording'],
  'Electro': ['Breakbeat', 'Miami Bass', 'Hip Hop'],
  'IDM': ['Glitch', 'Microsound', 'Braindance'],
  'Dub': ['Dub Techno', 'Reggae', 'Dancehall'],
  'Drum n Bass': ['Jungle', 'Breakbeat', 'Hardcore'],
  'Trance': ['Psytrance', 'Goa Trance', 'Progressive Trance'],
  'Industrial': ['EBM', 'Noise', 'Power Electronics'],
  'Experimental': ['Musique Concrete', 'Sound Art', 'Noise'],
  'Disco': ['Italo-Disco', 'Boogie', 'Nu-Disco', 'Funk'],
  'Hip Hop': ['Trip Hop', 'Abstract', 'Instrumental'],
  'Jazz': ['Free Jazz', 'Spiritual Jazz', 'Nu Jazz', 'Fusion'],
  'Funk': ['Disco', 'Boogie', 'P-Funk', 'Electro'],
  'Minimal': ['Minimal Techno', 'Microhouse', 'Click House'],
  'Dubstep': ['Grime', 'UK Garage', 'Bass Music'],
}

function computeGaps(ownedGenres, ownedStyles, sortedGenres, sortedStyles) {
  const gaps = []
  const seen = new Set()

  // Check adjacency for top genres
  for (const { name, count } of sortedGenres.slice(0, 8)) {
    const adjacent = GENRE_ADJACENCY[name] || []
    for (const adj of adjacent) {
      if (!ownedGenres.has(adj) && !ownedStyles.has(adj) && !seen.has(adj)) {
        gaps.push({
          genre: adj,
          reason: `${count} ${name} releases, 0 ${adj} — natural bridge`,
        })
        seen.add(adj)
        if (gaps.length >= 5) return gaps
      }
    }
  }

  // Also check style-level gaps
  for (const { name, count } of sortedStyles.slice(0, 10)) {
    const adjacent = GENRE_ADJACENCY[name] || []
    for (const adj of adjacent) {
      if (!ownedGenres.has(adj) && !ownedStyles.has(adj) && !seen.has(adj)) {
        gaps.push({
          genre: adj,
          reason: `Strong ${name} base (${count}), ${adj} is the missing link`,
        })
        seen.add(adj)
        if (gaps.length >= 5) return gaps
      }
    }
  }

  return gaps
}

// ---------------------------------------------------------------------------
// Sign-in with Discogs
//
// The session is a cookie that scripts cannot read: the browser sends it by
// itself with every call to our API. This module only remembers what the server
// answered about it. Components read that with getSession / subscribeSession.
// ---------------------------------------------------------------------------

const API_BASE = '/api'
const OLD_SESSION_KEY = 'discoworld-session-token'
const CALLBACK_PATH = `${API_BASE}/auth/discogs/callback`

/**
 * @typedef {object} Session
 * @property {boolean} ready - the server has answered
 * @property {boolean} available - the server offers the Discogs sign-in
 * @property {{discogs_username: string, avatar_url: string}|null} user
 * @property {boolean} reconnect - Discogs no longer accepts the access of this visitor
 * @property {'cancelled'|'expired'|'failed'|null} problem - how the last sign-in ended, if badly
 */

/** @type {Session} */
let session = { ready: false, available: false, user: null, reconnect: false, problem: null }
const listeners = new Set()

function updateSession(change) {
  session = { ...session, ...change }
  listeners.forEach(listener => listener())
}

/** @returns {Session} the same object until something changes */
export function getSession() {
  return session
}

/** Call `listener` after every change. Returns the function that stops it. */
export function subscribeSession(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function isSignedIn() {
  return session.user !== null
}

// MusicPlayer still asks by this name. It is a yes or no: there is no token here.
export { isSignedIn as getSessionToken }

/**
 * Call our API. Wherever it is noticed, a 401 means that the session has ended, and
 * a 409 that it goes on but Discogs wants the visitor to connect again.
 */
async function callApi(path, options) {
  const res = await fetch(`${API_BASE}${path}`, { credentials: 'same-origin', ...options })
  if (res.status === 401 && session.user) updateSession({ user: null, reconnect: false })
  if (res.status === 409 && session.user && !session.reconnect) updateSession({ reconnect: true })
  return res
}

async function readJson(path) {
  const res = await callApi(path)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

/** The answer of our API, asked once more a little later if need be. Undefined: still none. */
async function readPatiently(path) {
  for (const wait of [0, 3000]) {
    if (wait) await new Promise(resolve => setTimeout(resolve, wait))
    try {
      const res = await callApi(path)
      if (res.ok) return await res.json().catch(() => null) // a web page: no API here
      if (res.status !== 429 && res.status < 500) return null
    } catch {
      // no network
    }
  }
}

/**
 * Ask the server whether sign-in exists and who is signed in.
 * Without an API (static site), nobody is and it does not. A server that refuses
 * or fails says neither: what was known before stays.
 *
 * @returns {Promise<Session>}
 */
export async function checkSession() {
  try {
    sessionStorage.removeItem(OLD_SESSION_KEY) // no longer used
  } catch {
    // storage unavailable
  }
  const [config, me] = await Promise.all([readPatiently('/auth/config'), readPatiently('/auth/me')])
  updateSession({
    ready: true,
    ...(config !== undefined && { available: config?.discogs === true }),
    ...(me !== undefined && { user: me?.authenticated ? me.user : null }),
  })
  return session
}

/**
 * Go to Discogs to sign in. The server brings the visitor back to this page.
 *
 * @returns {Promise<boolean>} false when the sign-in could not start
 */
export async function initiateLogin() {
  try {
    const { pathname, search, hash } = window.location
    const here = encodeURIComponent(pathname + search + hash)
    const { authorize_url: url } = await readJson(`/auth/discogs/login?return_to=${here}`)
    window.location.assign(url)
    return true
  } catch {
    return false
  }
}

/**
 * Read, then remove from the address, what the sign-in left there.
 *
 * @returns {Promise<string|null>} what went wrong, or null
 */
export async function finishLogin() {
  const url = new URL(window.location.href)

  // The offline worker of the site can answer the return from Discogs with this
  // page instead of letting it reach the server. Hand it over, once.
  if (url.pathname === CALLBACK_PATH) {
    window.history.replaceState({}, '', '/')
    const res = await callApi(`/auth/discogs/callback${url.search}`).catch(() => null)
    if (!res?.redirected) {
      updateSession({ problem: 'failed' })
      return 'failed'
    }
    window.location.replace(res.url) // the page the visitor came from
    return null
  }

  const problem = url.searchParams.get('sign_in')
  if (!problem) return null
  url.searchParams.delete('sign_in')
  window.history.replaceState({}, '', url.pathname + url.search + url.hash)
  const known = ['cancelled', 'expired'].includes(problem) ? problem : 'failed'
  updateSession({ problem: known })
  return known
}

export function clearLoginProblem() {
  if (session.problem) updateSession({ problem: null })
}

async function leave(path, method) {
  try {
    const res = await callApi(path, { method })
    // 401: the session was already over, which is what was asked for.
    if (!res.ok && res.status !== 401) return false
  } catch {
    return false
  }
  updateSession({ user: null, reconnect: false })
  return true
}

/** Sign out of this browser. @returns {Promise<boolean>} */
export function logout() {
  return leave('/auth/logout', 'POST')
}

/** Sign out of every browser. @returns {Promise<boolean>} */
export function logoutEverywhere() {
  return leave('/auth/logout-everywhere', 'POST')
}

/** Erase the account and everything the server keeps with it. @returns {Promise<boolean>} */
export async function deleteMyData() {
  try {
    const res = await callApi('/auth/me', { method: 'DELETE' })
    if (!res.ok) return false
  } catch {
    return false
  }
  clearCachedProfile()
  updateSession({ user: null, reconnect: false })
  return true
}

/**
 * Recommendations from the signed-in visitor's own collection.
 *
 * @returns {Promise<{recommendations: Array, message?: string}>}
 * @throws {Error} with `status`, the HTTP status, when there was an answer
 */
export async function fetchPersonalRecommendations() {
  const res = await callApi('/recommendations/personal')
  if (!res.ok) throw Object.assign(new Error('RECOMMENDATIONS_UNAVAILABLE'), { status: res.status })
  return res.json()
}

// ---------------------------------------------------------------------------
// Wantlist — server-signed writes to the user's Discogs wantlist
// ---------------------------------------------------------------------------

/**
 * Fetch the Discogs release ids already in the user's wantlist mirror.
 * @returns {Promise<number[]|null>} ids, or null when not signed in / API down
 */
export async function fetchWantlistIds() {
  if (!isSignedIn()) return null
  try {
    const data = await readJson('/wantlist/ids')
    return Array.isArray(data.ids) ? data.ids : []
  } catch {
    return null
  }
}

async function changeWant(releaseId, method) {
  if (!isSignedIn()) return false
  try {
    const res = await callApi(`/wantlist/${encodeURIComponent(releaseId)}`, { method })
    return res.ok
  } catch {
    return false
  }
}

/**
 * Add a release to the user's Discogs wantlist.
 * @param {number|string} releaseId
 * @returns {Promise<boolean>} success
 */
export function addWant(releaseId) {
  return changeWant(releaseId, 'PUT')
}

/**
 * Remove a release from the user's Discogs wantlist.
 * @param {number|string} releaseId
 * @returns {Promise<boolean>} success
 */
export function removeWant(releaseId) {
  return changeWant(releaseId, 'DELETE')
}

// ---------------------------------------------------------------------------
// localStorage cache
// ---------------------------------------------------------------------------

function getCachedProfile(username) {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const cache = JSON.parse(raw)
    if (cache.username !== username) return null
    if (Date.now() - cache.timestamp > CACHE_TTL) return null
    return cache.profile
  } catch {
    return null
  }
}

function setCachedProfile(username, profile) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({
      username,
      profile,
      timestamp: Date.now(),
    }))
  } catch {
    // localStorage full or unavailable
  }
}

export function clearCachedProfile() {
  try {
    localStorage.removeItem(CACHE_KEY)
  } catch {
    // ignore
  }
}

/**
 * Full import flow: fetch collection + wantlist, compute profile, cache.
 *
 * @param {string} username
 * @param {(phase: string, loaded: number, total: number) => void} onProgress
 * @param {object} options
 * @param {boolean} options.force - skip cache
 * @returns {Promise<{profile: object, releases: Array, wantlist: Array}>}
 */
export async function importCollection(username, onProgress, { force = false } = {}) {
  // Check cache first
  if (!force) {
    const cached = getCachedProfile(username)
    if (cached) {
      onProgress?.('cached', 0, 0)
      return { profile: cached, releases: [], wantlist: [], fromCache: true }
    }
  }

  // Fetch collection
  onProgress?.('collection', 0, 0)
  const rawReleases = await fetchCollection(username, (loaded, total) => {
    onProgress?.('collection', loaded, total)
  })

  // Parse releases
  const releases = rawReleases.map(r => parseRelease(r, 'collection'))

  // Fetch wantlist
  onProgress?.('wantlist', 0, 0)
  const rawWantlist = await fetchWantlist(username, (loaded, total) => {
    onProgress?.('wantlist', loaded, total)
  })
  const wantlist = rawWantlist.map(r => parseRelease(r, 'wantlist'))

  // Compute profile
  onProgress?.('analyzing', 0, 0)
  const profile = computeTasteProfile(username, releases, wantlist)

  // Cache
  setCachedProfile(username, profile)

  return { profile, releases, wantlist, fromCache: false }
}
