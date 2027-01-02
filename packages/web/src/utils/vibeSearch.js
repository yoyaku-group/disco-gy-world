// What typed words find among places, artists, labels and the
// tracks of our selection. Records of the shop
// come from /api/search and are never filtered again here.
//
// Accents, capitals, spaces, hyphens and apostrophes do not count. A name answers when
// it holds every word typed, or when every word of the name was typed. Typos are tried
// only when nothing matched: words of 4 letters or more, one letter wrong, two from 7.

const LETTERS = { ø: 'o', æ: 'ae', œ: 'oe', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ß: 'ss', ı: 'i' }

export const norm = (text) => String(text ?? '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f'’‘`´ʼ]/g, '')
  .replace(/[øæœłđðþßı]/g, (letter) => LETTERS[letter])
  .replace(/&/g, ' and ')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim()

export const wordsOf = (text) => norm(text).split(' ').filter(Boolean)

/**
 * How many letters to change, add or remove to go from one word to the other; two
 * neighbours swapped count as one.
 */
function distance(a, b) {
  let before = []
  let above = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i]
    for (let j = 1; j <= b.length; j += 1) {
      row[j] = Math.min(above[j] + 1, row[j - 1] + 1, above[j - 1] + (a[i - 1] !== b[j - 1]))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1)
    }
    before = above
    above = row
  }
  return above[b.length]
}

const near = (typed, word) => {
  if (typed.length < 4 || word.length < 4) return false
  const allowed = typed.length >= 7 ? 2 : 1
  return Math.abs(typed.length - word.length) <= allowed && distance(typed, word) <= allowed
}

/**
 * How well a name answers the words typed: 0 not at all, 100 it is that very name.
 * A name that holds every word typed comes before one that was only part of them
 * ("Deep House" before "House" for "deep house").
 */
export function scoreName(words, name, typo = false) {
  const own = wordsOf(name)
  const joined = own.join('')
  const query = words.join('')
  if (!joined || !query) return 0
  if (query === joined) return 100
  // One or two letters count at the start of a word only.
  const holds = (word) => (word.length <= 2 ? own.some((o) => o.startsWith(word)) : joined.includes(word))
    || (typo && own.some((o) => near(word, o)))
  if (words.every(holds)) return joined.startsWith(query) ? 80 : 60
  const typed = (o) => words.includes(o) || (typo && words.some((word) => near(word, o)))
  if (joined.length > 1 && (words.includes(joined) || own.every(typed))) return 40 + Math.min(own.length, 9)
  return 0
}

const best = (words, name, also, typo) => Math.max(
  scoreName(words, name, typo),
  // Another name of a place counts, just behind the name itself.
  ...also.map((other) => Math.max(scoreName(words, other, typo) - 5, 0)),
)

/**
 * Places that answer, best first: [{ kind: 'genre'|'city', id, name, score }].
 * Equal answers: the one with more records first, then the better known one.
 */
export function findPlaces(query, { genres = [], details = null, cities = [], counts = {} }, typo = false) {
  const words = wordsOf(query)
  const found = [
    ...genres.map((g) => ({
      kind: 'genre',
      id: g.slug,
      name: g.name,
      score: best(words, g.name, details?.genres[g.slug]?.also ?? [], typo),
      stock: counts[g.slug] ?? 0,
      known: g.releases ?? 0,
    })),
    ...cities.map((c) => ({
      kind: 'city', id: c.id, name: c.name, score: best(words, c.name, c.english ? [c.english] : [], typo), stock: 0, known: 0,
    })),
  ]
  return found
    .filter((place) => place.score > 0)
    .sort((a, b) => b.score - a.score || b.stock - a.stock || b.known - a.known || a.name.localeCompare(b.name))
}

/** Tracks of our selection: each word typed stands in one of its fields. [{ slug, track }] */
export function findTracks(query, details, typo = false) {
  const words = wordsOf(query)
  if (!words.length || !details) return []
  const found = []
  const seen = new Set()
  for (const [slug, genre] of Object.entries(details.genres)) {
    for (const track of genre.records ?? []) {
      const fields = [track.artist, track.title, track.label]
      const answers = words.every((word) => fields.some((field) => {
        const own = wordsOf(field)
        return own.join('').includes(word) || (typo && own.some((o) => near(word, o)))
      }))
      const key = `${norm(track.artist)}|${norm(track.title)}`
      if (answers && !seen.has(key)) {
        seen.add(key)
        found.push({ slug, track })
      }
    }
  }
  return found
}

/**
 * Does a record of the shop hold the words as they were typed? When none does, the shop
 * answers with near titles: a word of 4 letters or more is written another way there.
 */
export function spelled(query, { title, artists, labels, sku }) {
  const own = [title, ...artists, ...labels, sku].map((text) => wordsOf(text).join('')).join('|')
  return wordsOf(query).every((word) => word.length < 4 || own.includes(word))
}

/** The names among `names` that answer, without "Various Artists", best first. */
export function findNames(query, names, typo = false) {
  const words = wordsOf(query)
  return [...new Set(names)]
    .filter((name) => norm(name) !== 'various artists')
    .map((name) => ({ name, score: scoreName(words, name, typo) }))
    .filter((found) => found.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((found) => found.name)
}
