// The languages of the page: every sentence also exists in French, in purchase.fr.json
// (the texts of the map, the genres and the cities are in public/data/fr-*.json). The English
// sentence, whole, is the key. A component that calls t() also calls useLanguage(), so that it
// is drawn again when the visitor changes language. No component holds French itself.
import { create } from 'zustand'
import dictionary from './purchase.fr.json'

const KEY = 'world-language'

/** The amount of the price line, written once. Read it again on the shop on release day. */
export const DELIVERY = { amount_minor: 450, currency: 'EUR' }

/** Without the [brackets] that mark links. */
const plain = (text) => text.replace(/[[\]]/g, '')

// "pages.*" and "shop.*" belong to the plain pages and to the shop.
const sentences = new Map(dictionary.sentences
  .filter(({ id }) => !id.startsWith('pages.') && !id.startsWith('shop.'))
  .map((sentence) => [plain(sentence.en), sentence]))

/** French when the browser asks for French before English, or when the visitor chose it. */
export function firstLanguage(asked = navigator.languages ?? []) {
  try {
    const kept = localStorage.getItem(KEY)
    if (kept === 'fr' || kept === 'en') return kept
  } catch { /* no storage: the browser decides */ }
  return asked.find((l) => /^(fr|en)\b/i.test(l))?.toLowerCase().startsWith('fr') ? 'fr' : 'en'
}

const useWords = create(() => ({ lang: firstLanguage() }))

export function setLang(lang) {
  try { localStorage.setItem(KEY, lang) } catch { /* kept until the page closes */ }
  useWords.setState({ lang })
}

/** Call `tell(lang)` at each change of language. */
export const onLanguage = (tell) => useWords.subscribe((now, before) => { if (now.lang !== before.lang) tell(now.lang) })

/** [lang, setLang] */
export function useLanguage() {
  return [useWords((s) => s.lang), setLang]
}

const locale = () => (useWords.getState().lang === 'fr' ? 'fr-FR' : 'en-GB')
// Space Grotesk has no narrow no-break space: French thousands get the wide one.
const spaced = (text) => text.replace(/\u202f/g, '\u00a0')

/** { amount_minor, currency } as "€20.50" or "20,50 €". */
export function amount(price) {
  return spaced(new Intl.NumberFormat(locale(), { style: 'currency', currency: price.currency })
    .format(price.amount_minor / 100))
}

// Kept: a new one for each hill is the dearest part of a frame of the map.
const formats = new Map()

/** A number of records or places: "2,113" or "2 113". */
export const count = (n) => {
  const wanted = locale()
  if (!formats.has(wanted)) formats.set(wanted, new Intl.NumberFormat(wanted))
  return spaced(formats.get(wanted).format(n))
}

/** "14:05", for {time}. */
export const time = (at) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** "25 December" or "25 décembre", with the year when asked, for {date}. */
export const day = (at, { year = false } = {}) => new Date(at)
  .toLocaleDateString(locale(), { day: 'numeric', month: 'long', ...(year && { year: 'numeric' }) })

const french = (english) => (useWords.getState().lang === 'fr' ? sentences.get(plain(english))?.fr : undefined)

const fill = (text, values) => text.replace(/\{(\w+)\}/g, (all, name) => {
  if (values[name] !== undefined) return values[name]
  return name === 'delivery' ? amount(DELIVERY) : all
})

const given = new Set() // the French sentences of this visit, as they were shown

/** The sentence in the language of the page; English when there is no French for it. */
export function t(english, values = {}) {
  const translated = french(english)
  const text = fill(plain(translated ?? english), values)
  if (translated) given.add(text)
  return text
}

/** The language of a sentence that t() gave: for what is read aloud, which has no element of its own. */
export const languageOf = (text) => (given.has(text) ? 'fr' : 'en')

/** 'fr' when t(english) answers in French: put it as lang= on the element that shows it. */
export const langOf = (english) => (french(english) ? 'fr' : undefined)

/**
 * The sentence in pieces, [{ text, href? }], for the sentences whose [words] are links.
 * The addresses are those of the dictionary, in the language shown.
 */
export function linked(english, values = {}) {
  const known = sentences.get(plain(english))
  const shown = french(english)
  const lang = shown ? 'fr' : 'en'
  const links = [...(known?.links ?? [])]
  return (shown ?? known?.en ?? english).split(/(\[[^\]]*\])/).filter(Boolean).map((part) => {
    if (!part.startsWith('[')) return { text: fill(part, values) }
    const name = links.shift()
    return { text: fill(part.slice(1, -1), values), href: dictionary.meta.links[name]?.[lang] }
  })
}

// The choice made in another tab counts here too.
window.addEventListener('storage', (e) => {
  if (e.key === KEY) useWords.setState({ lang: firstLanguage() })
})
