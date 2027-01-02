import { afterEach, describe, expect, it } from 'vitest'
import { amount, count, firstLanguage, langOf, linked, setLang, t } from '../lib/words'

const PRICE_LINE = 'French VAT included. [Delivery from {delivery} in France]'

afterEach(() => {
  setLang('en')
  localStorage.clear()
})

describe('words', () => {
  it('shows the English sentence, with its values, when there is no French', () => {
    setLang('fr')
    expect(t('Listen to {genre} at dawn', { genre: 'Meadow' })).toBe('Listen to Meadow at dawn')
    expect(langOf('Listen to {genre} at dawn')).toBeUndefined()
  })

  it('shows the French of a sentence, and marks it', () => {
    setLang('fr')
    expect(t('French VAT included')).toBe('TVA française comprise')
    expect(langOf('French VAT included')).toBe('fr')
  })

  it('writes prices and numbers as each language does, with a space the font has', () => {
    expect(amount({ amount_minor: 2050, currency: 'EUR' })).toBe('€20.50')
    expect(count(2113)).toBe('2,113')
    setLang('fr')
    expect(amount({ amount_minor: 2050, currency: 'EUR' })).toBe('20,50\u00a0€')
    expect(count(2113)).toBe('2\u00a0113')
  })

  it('cuts a sentence at its links, with the address of its language', () => {
    expect(linked(PRICE_LINE)).toEqual([
      { text: 'French VAT included. ' },
      { text: 'Delivery from €4.50 in France', href: 'https://yoyaku.io/shipping-rates/' },
    ])
    setLang('fr')
    expect(linked(PRICE_LINE)[1]).toEqual({ text: 'Livraison à partir de 4,50\u00a0€ en France', href: 'https://yoyaku.io/fr/shipping-rates/' })
  })

  it('leaves out the sentences of the plain pages and of the shop', async () => {
    const { default: dictionary } = await import('../lib/purchase.fr.json')
    const own = new Set(dictionary.sentences.filter(({ id }) => !/^(pages|shop)\./.test(id)).map(({ en }) => en))
    const theirs = dictionary.sentences.filter(({ id, en }) => /^(pages|shop)\./.test(id) && !own.has(en))
    expect(theirs.length).toBeGreaterThan(0)
    setLang('fr')
    for (const { en } of theirs) expect(langOf(en), en).toBeUndefined()
  })

  it('speaks French to a browser that asks for it before English, unless the visitor chose', () => {
    expect(firstLanguage(['fr-FR', 'en'])).toBe('fr')
    expect(firstLanguage(['en-GB', 'fr'])).toBe('en')
    expect(firstLanguage(['de'])).toBe('en')
    setLang('en')
    expect(firstLanguage(['fr'])).toBe('en')
  })

  it('takes the choice made in another tab', () => {
    expect(t('French VAT included')).toBe('French VAT included')
    localStorage.setItem('world-language', 'fr')
    window.dispatchEvent(new StorageEvent('storage', { key: 'world-language' }))
    expect(t('French VAT included')).toBe('TVA française comprise')
  })
})
