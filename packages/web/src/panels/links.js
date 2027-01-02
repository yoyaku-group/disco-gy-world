// The addresses the panels give out or lead to.
import { codeOf } from './walks'

/**
 * The address to give for a target, or null. Genres and records leave for their plain
 * pages, in the language `lang`; `sku` is the record in front, `walk` a resolved walk (walks.js).
 */
export function addressFor(target, { sku = null, walk = null, lang = 'en', origin = window.location.origin } = {}) {
  const { kind, id } = target
  if (kind === 'genre') return `${origin}${lang === 'fr' ? '/fr' : ''}/genre/${encodeURIComponent(id)}`
  if (kind === 'record') return `${origin}/record/${encodeURIComponent(id)}`
  if (kind === 'city') return `${origin}/?city=${encodeURIComponent(id)}`
  if (kind === 'walk') return walk?.stops.length ? `${origin}/#path=${codeOf(walk)}` : null
  // An artist, a label or a list has no page of its own: the record in front has one.
  return sku ? `${origin}/record/${encodeURIComponent(sku)}` : null
}

/** The website as the open map gives it, only when it is a web address. */
export function website(value) {
  const first = String(value ?? '').split(';')[0].trim()
  if (!first) return null
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(first) ? first : `https://${first}`)
    return ['http:', 'https:'].includes(url.protocol) && url.hostname.includes('.') ? url.href : null
  } catch {
    return null
  }
}
