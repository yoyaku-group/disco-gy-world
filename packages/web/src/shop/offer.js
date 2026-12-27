// What may be said about one record right now. Read `health`
// before `mode`: a shop that is silent or old gives no price,
// and "off" only counts when the shop is heard.
import { t } from '../lib/words'

/**
 * { kind, price, reason }: kind is 'wait' (nothing known yet), 'silent', 'off', or the
 * state of the record ('buy', 'reserve', 'preorder', 'soon', 'sold_out', 'unavailable').
 */
export function viewOf(record, { offers, health, mode, ready, failed }) {
  const none = (kind) => ({ kind, price: null, reason: null })
  if (health !== 'ok') return none('silent')
  if (!ready) return none(failed ? 'silent' : 'wait')
  if (mode === 'off') return none('off')
  // The last live answer for this record comes before what its list said.
  const { state, price = null, reason = null } = offers[record.sku] ?? record
  if (!state) return none('wait') // kept on this device: the shop has not said yet
  if (state === 'buy' && !price) return none('silent')
  return { kind: reason === 'sold_out' ? 'sold_out' : state, price, reason }
}

/** The state in words, as a line of the basket says it. */
export function wordOf({ kind, reason }) {
  if (kind === 'sold_out') return t('Sold out')
  if (kind === 'reserve') return t('To reserve')
  if (kind === 'preorder') return t('Pre-order')
  if (kind === 'soon') return t('Coming soon')
  return reason === 'held' ? t('Held right now') : t('Not available right now')
}

/** "Nora Plume, Oskar Vell and more". */
export const who = ({ artists }) =>
  (artists.length > 2 ? `${artists.slice(0, 2).join(', ')} ${t('and more')}` : artists.join(', '))

/** `fr` or `en` address of a page of the shop. */
export const shopPage = (name, lang) => `https://yoyaku.io/${lang === 'fr' ? 'fr/' : ''}${name}/`

/** An address the shop gave, in the language shown: each of its pages has its French under /fr/. */
export const inLanguage = (url, lang) => (lang === 'fr' ? url?.replace(/^(https?:\/\/[^/]+)\//, '$1/fr/') : url)
