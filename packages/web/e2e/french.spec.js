// A browser that asks for French: what concerns buying and the YouTube choice is French on
// every screen of the way to the shop. No English sentence of purchase.fr.json may show.
import { readFileSync } from 'node:fs'
import { expect, SHOP, test } from './fixtures.js'

test.use({ locale: 'fr-FR' })

const { sentences } = JSON.parse(readFileSync(new URL('../src/lib/purchase.fr.json', import.meta.url)))
// Words of the controls, in English by decision outside the shop and the YouTube question.
const CONTROLS = ['Close', 'Map']
const RULES = sentences
  .filter(({ id, en, fr }) => !/^(pages|shop)\./.test(id) && en !== fr)
  // The sentence, what follows a value it starts with, and the pieces around its links.
  .flatMap(({ en }) => {
    const whole = en.replace(/[[\]]/g, '')
    return [whole, whole.replace(/^\{\w+\}/, ''), ...en.split(/[[\]]/)]
  })
  .map((piece) => piece.replace(/\s+/g, ' ').trim())
  .filter((piece) => /[A-Za-z]{2}/.test(piece.replace(/\{\w+\}/g, '')))
  .map((piece) => `^${piece.replace(/[.*+?^$()|\\]/g, '\\$&').replace(/\{\w+\}/g, '.+?')}$`)

/** The English sentences read or heard inside `scope`. */
const english = (page, scope = 'body', controls = CONTROLS) => page.evaluate(({ scope, rules, controls }) => {
  const root = document.querySelector(scope)
  const texts = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement.closest('script, style, noscript')) texts.push(node.textContent)
  }
  for (const element of [root, ...root.querySelectorAll('[aria-label], [title], [alt], [placeholder]')]) {
    for (const name of ['aria-label', 'title', 'alt', 'placeholder']) texts.push(element.getAttribute(name) ?? '')
  }
  const tests = rules.map((rule) => new RegExp(rule))
  return [...new Set(texts.map((text) => text.replace(/\s+/g, ' ').trim()))]
    .filter((text) => text && !controls.includes(text) && tests.some((rule) => rule.test(text)))
}, { scope, rules: RULES, controls })

const inFrench = async (page, screen, scope, controls) => expect.soft(await english(page, scope, controls), screen).toEqual([])

test.beforeEach(async ({ request, baseURL, shop }) => {
  await shop({ reset: true })
  await expect.poll(async () => {
    const answer = await request.get(`${baseURL.replace('visitor.', '')}/api/shop/record/ZZT001`)
    const { record } = answer.ok() ? await answer.json() : {}
    return record && `${record.state} ${record.price?.amount_minor}`
  }, { timeout: 30_000 }).toBe('buy 1000')
})

const press = (locator) => (test.info().project.use.hasTouch ? locator.tap() : locator.click())
const bar = (page, name) => page.locator('[data-part="BottomBar"]').getByRole('button', { name })
const dock = (page) => page.locator('[data-part="RecordDock"]')
const basket = (page) => page.locator('[data-part="BasketPage"]')

test('from a record to the basket and the lists, in French', async ({ page, shop }) => {
  await page.goto('/')
  await expect(bar(page, 'En stock')).toBeVisible()
  await inFrench(page, 'the first screen')

  // The sheet asks the shop when it opens: the price changes only once it has its answer.
  const checked = page.waitForResponse((r) => r.url().includes('/api/shop/live'))
  await page.goto('/?genre=deepquay&record=ZZT001')
  await checked
  await expect(dock(page)).toContainText('TVA française comprise')
  await inFrench(page, 'a record on sale')

  await shop({ price: { id: 1001, amount_minor: 1200 } })
  await press(dock(page).locator('button.buy'))
  await expect(dock(page)).toContainText('Le prix a changé')
  await inFrench(page, 'a price that changed')

  await press(dock(page).getByRole('button', { name: '+ Panier' }))
  await page.goto('/?genre=openmeadow&record=ZZT011')
  await press(dock(page).getByRole('button', { name: '+ Panier' }))
  await press(dock(page).getByRole('button', { name: 'Dans le panier' }))
  await expect(basket(page).locator('button.buy')).toBeVisible()
  await inFrench(page, 'the basket')
  // One sold record beside one on sale: the notice, the line and what stays.
  await shop({ sell_out: 1001 })
  await page.reload()
  await expect(basket(page)).toContainText('Un disque a été vendu.')
  await inFrench(page, 'a record sold in the basket')

  for (const address of ['/?genre=copper&record=ZZT005', '/?genre=darktunnel&record=ZZT006',
    '/?genre=signal&record=ZZT007', '/?genre=copperacid&record=ZZT008']) {
    await page.goto(address)
    await expect(dock(page).getByRole('link')).toBeVisible()
    await inFrench(page, address)
  }

  await page.goto('/')
  await press(bar(page, 'En stock'))
  const stock = page.locator('[data-part="StockPage"]')
  await expect(stock.locator('[data-part="RecordStrip"] button').first()).toBeVisible()
  await inFrench(page, 'in stock, by genre')
  await press(stock.getByRole('button', { name: 'Récents' }))
  await expect(stock.locator('[data-part="RecordRow"]').first()).toBeVisible()
  await inFrench(page, 'in stock, newest')

  await page.goto('/')
  await press(bar(page, 'Recherche'))
  await expect(page.locator('[data-part="Page"] ul.rows li').first()).toBeVisible()
  await inFrench(page, 'search, before a word is typed')
  await page.locator('[data-part="Page"] input').fill('kitchen')
  await expect(page.locator('[data-part="RecordResults"] [data-part="RecordRow"]').first()).toBeVisible()
  await inFrench(page, 'search results')

  await page.route('**/api/shop/in-stock**', (route) => route.fulfill({ status: 500, body: '' }))
  await page.goto('/?genre=meadow')
  await expect(page.locator('.stop-failed')).toBeVisible()
  await inFrench(page, 'a place whose list did not load')
})

test('the shop away, and the YouTube question, in French', async ({ page, context, shop, request }) => {
  await shop({ error: 500 })
  await page.goto('/?genre=deepquay&record=ZZT001')
  await expect(dock(page)).toContainText('La boutique ne répond pas')
  await inFrench(page, 'a silent shop')
  await context.setOffline(true)
  await expect(dock(page)).toContainText('Vous êtes hors ligne')
  await inFrench(page, 'offline')
  await context.setOffline(false)

  await shop({ error: null, mode: 'off' })
  await expect.poll(async () => (await (await request.get('/api/shop/status')).json()).mode).toBe('off')
  await page.goto('/?genre=deepquay&record=ZZT001')
  await expect(dock(page)).toContainText('À écouter ici')
  await inFrench(page, 'a shop switched off')

  await page.goto('/?genre=saltdisco')
  await press(page.getByRole('button', { name: 'Écouter la sélection' }))
  const question = page.getByRole('dialog')
  await expect(question).toContainText('YouTube (Google) recevra')
  await inFrench(page, 'the YouTube question', 'dialog', [])
})
