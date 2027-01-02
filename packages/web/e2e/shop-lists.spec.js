// "In stock", search results and the small basket, as a visitor uses them.
import { expect, SHOP, test } from './fixtures.js'

const press = (locator) => (test.info().project.use.hasTouch ? locator.tap() : locator.click())
const bar = (page, name) => page.locator('[data-part="BottomBar"]').getByRole('button', { name })
const basket = (page) => page.locator('[data-part="BasketPage"]')
const dock = (page) => page.locator('[data-part="RecordDock"]')
const handoffs = async (request) => (await (await request.get(`${SHOP}/__control`)).json()).handoffs

/** Lines as "+ Basket" keeps them, for the ids of the pretend shop. */
async function keep(page, skus) {
  const lines = []
  for (const sku of skus) {
    const { record } = await (await page.request.get(`/api/shop/record/${encodeURIComponent(sku)}`)).json()
    const { id, title, artists, price, image } = record
    lines.push({ id, sku, title, artists, price, image })
  }
  await page.evaluate((list) => localStorage.setItem('world-basket', JSON.stringify(list)), lines)
}

/** Load the page again, up to the answer about what the basket holds. */
async function arrive(page) {
  const asked = page.waitForResponse((r) => r.url().includes('/api/shop/live'))
  await page.reload()
  await asked
}

const openBasket = async (page) => {
  await press(bar(page, /^Basket/))
  await expect(basket(page)).toBeVisible()
}

test('"In stock": by genre, newest, lowest price, and a genre in full', async ({ page }) => {
  await page.goto('/')
  await press(bar(page, 'In stock'))
  const stock = page.locator('[data-part="StockPage"]')
  await expect(stock).toContainText('36 records at YOYAKU, Paris')
  await expect(stock.locator('[data-part="RecordStrip"] button').first()).toBeVisible()
  await press(stock.getByRole('button', { name: 'Lowest price' }))
  await expect(stock.locator('[data-part="RecordRow"]').first()).toContainText('First Light')
  await expect(stock.locator('[data-part="RecordRow"]').first()).toContainText('€10.00')
  await press(stock.getByRole('button', { name: 'By genre' }))
  await press(stock.getByRole('button', { name: 'See all 5 in Meadow' }))
  const place = page.locator('[data-part="PlacePage"]')
  await expect(place).toContainText('5 in stock')
  await press(place.locator('[data-part="RecordRow"] button[data-sku]').nth(1))
  await expect(dock(page).locator('button.buy')).toBeVisible()
  await expect(page.locator('.stop-head h1')).toHaveText('Meadow')
})

test('a record taken from a list of the shop stands in front', async ({ page }) => {
  await page.goto('/')
  await press(bar(page, 'In stock'))
  await press(page.getByRole('button', { name: 'Newest' }))
  const row = page.locator('[data-part="RecordRow"]').nth(2)
  const title = await row.locator('b').textContent()
  await press(row.locator('button[data-sku]'))
  await expect(page.locator('[data-part="RecordSheet"] h2')).toHaveText(title)
  await expect(page.locator('.stop-line')).toContainText('Record 3 of')
})

test('a list that does not load says so and tries again', async ({ page }) => {
  let broken = true
  await page.route('**/api/shop/in-stock**', (route) => (broken ? route.fulfill({ status: 500, body: '' }) : route.continue()))
  await page.goto('/')
  await press(bar(page, 'In stock'))
  const stock = page.locator('[data-part="StockPage"]')
  await press(stock.getByRole('button', { name: 'Newest' }))
  await expect(stock.getByRole('alert')).toContainText('This list did not load.')
  broken = false
  await press(stock.getByRole('button', { name: 'Try again' }))
  await expect(stock.locator('[data-part="RecordRow"]').first()).toBeVisible()
})

test('a long list goes on to its last record', async ({ page }) => {
  // The pretend shop holds less than one page: here three pages, of 50, 50 and 7.
  await page.route('**/api/shop/in-stock**', async (route) => {
    const asked = new URL(route.request().url()).searchParams
    if (asked.get('sort') !== 'new' || asked.get('genre')) return route.continue()
    const from = Number(asked.get('cursor') ?? 0)
    const items = Array.from({ length: Math.min(50, 107 - from) }, (_, i) => ({
      id: 9000 + from + i, sku: `LONG${from + i}`, title: `Long ${from + i}`, artists: ['Nora Plume'], labels: ['Quiet Harbour'], genres: ['meadow'], styles: [],
      state: 'buy', price: { amount_minor: 1000, currency: 'EUR' }, format: '12"', image: null, has_audio: false, url: 'https://shop.invalid/',
    }))
    await route.fulfill({ json: { total: 107, items, next: from + 50 < 107 ? String(from + 50) : null, stale: false } })
  })
  await page.goto('/')
  await press(bar(page, 'In stock'))
  const stock = page.locator('[data-part="StockPage"]')
  await press(stock.getByRole('button', { name: 'Newest' }))
  const rows = stock.locator('[data-part="RecordRow"]')
  await expect.poll(async () => {
    await rows.last().scrollIntoViewIfNeeded()
    return rows.count()
  }).toBe(107)
  await expect(rows.last()).toContainText('Long 106')
})

/** Meadow with 107 records, 50 at a time. The pages after the first wait for `late`, and are lost while `lost()`. */
async function longMeadow(page, { late, lost = () => false } = {}) {
  await page.route('**/api/shop/in-stock?*genre=meadow*', async (route) => {
    const asked = new URL(route.request().url()).searchParams
    if (asked.get('sort') !== 'new' || asked.get('state') !== 'buy') return route.continue()
    const from = Number(asked.get('cursor') ?? 0)
    if (from > 0) await late
    if (from > 0 && lost()) return route.fulfill({ status: 500, body: '' })
    const items = Array.from({ length: Math.min(50, 107 - from) }, (_, i) => ({
      id: 9000 + from + i, sku: `LONG${from + i}`, title: `Long ${from + i}`, artists: ['Nora Plume'], labels: ['Quiet Harbour'], genres: ['meadow'], styles: [],
      state: 'buy', price: { amount_minor: 1000, currency: 'EUR' }, format: '12"', image: null, has_audio: false, url: 'https://shop.invalid/',
    }))
    await route.fulfill({ json: { total: 107, items, next: from + 50 < 107 ? String(from + 50) : null, stale: false } })
  })
}

test('a thumb that goes down the list of a genre fast meets its records, not what the page says after them', async ({ page }) => {
  await longMeadow(page)
  await page.goto('/?genre=meadow')
  await press(page.locator('[data-key="see-all"]'))
  const place = page.locator('[data-part="PlacePage"]')
  await expect(place).toContainText('107 in stock')
  const rows = place.locator('ul.records').first().locator('li')
  await expect(rows).toHaveCount(50)
  // Down by most of a screen, eight times a second: the last row here is never the last one on the screen.
  for (let i = 0; i < 80 && await rows.count() < 107; i += 1) {
    const past = await place.evaluate((element) => {
      const page = element.closest('.layer')
      page.scrollBy(0, 400)
      const last = element.querySelector('ul.records').lastElementChild.getBoundingClientRect()
      return last.bottom < page.getBoundingClientRect().bottom
    })
    expect(past, `after ${i + 1} moves`).toBe(false)
    await page.waitForTimeout(120)
  }
  await expect(rows).toHaveCount(107)
})

test('on a slow line, a list that is not whole ends with grey rows, and what follows it waits', async ({ page }) => {
  let release
  await longMeadow(page, { late: new Promise((done) => { release = done }) })
  await page.goto('/?genre=meadow')
  await press(page.locator('[data-key="see-all"]'))
  const place = page.locator('[data-part="PlacePage"]')
  const rows = place.locator('ul.records').first().locator('li')
  await expect(rows).toHaveCount(50)
  await rows.last().evaluate((row) => row.scrollIntoView({ block: 'center' }))
  await expect(place.locator('.grey-rows li').first()).toBeVisible()
  await expect(place.locator('[data-part="PlaceText"]')).toHaveCount(0)
  const links = page.locator('[data-part="Page"] > [data-part="SiteLinks"]')
  await expect(links).toBeHidden()
  const seen = await rows.last().boundingBox()
  release()
  await expect(rows).toHaveCount(100)
  // The record that was read has not moved.
  expect((await rows.nth(49).boundingBox()).y).toBeCloseTo(seen.y, 0)
  await rows.last().evaluate((row) => row.scrollIntoView({ block: 'center' }))
  await expect(rows).toHaveCount(107)
  await expect(place.locator('.grey-rows')).toHaveCount(0)
  await expect(place.locator('[data-part="PlaceText"]')).toHaveCount(1)
  await expect(links).toBeVisible()
})

test('when the rest of a list does not load, the page says so, then goes on by itself', async ({ page }) => {
  let broken = true
  await longMeadow(page, { lost: () => broken })
  await page.goto('/?genre=meadow')
  await press(page.locator('[data-key="see-all"]'))
  const place = page.locator('[data-part="PlacePage"]')
  const rows = place.locator('ul.records').first().locator('li')
  await expect(rows).toHaveCount(50)
  await rows.last().evaluate((row) => row.scrollIntoView({ block: 'center' }))
  await expect(place.getByRole('alert')).toContainText('The rest of this list did not load.')
  await expect(place.locator('[data-part="PlaceText"]')).toHaveCount(0)
  broken = false
  await expect(rows).toHaveCount(100)
  await expect(place.getByRole('alert')).toHaveCount(0)
})

test('the records to reserve that come late push nothing away', async ({ page }) => {
  let release
  const late = new Promise((done) => { release = done })
  await page.route('**/api/shop/in-stock?*state=later*', async (route) => { await late; await route.continue() })
  await page.goto('/?genre=meadow')
  await press(page.locator('[data-key="see-all"]'))
  const place = page.locator('[data-part="PlacePage"]')
  await expect(place.locator('ul.records li')).toHaveCount(5)
  const links = page.locator('[data-part="Page"] > [data-part="SiteLinks"]')
  await expect(links).toBeHidden()
  await expect(place.locator('[data-part="PlaceText"]')).toHaveCount(0)
  release()
  await expect(links).toBeVisible()
  await expect(place.locator('[data-part="PlaceText"]')).toHaveCount(1)
})

test('a record opened from "Newest" goes on with the list, past the records that had been loaded', async ({ page }) => {
  // Three at a time, of eight.
  await page.route('**/api/shop/in-stock**', async (route) => {
    const asked = new URL(route.request().url()).searchParams
    if (asked.get('sort') !== 'new' || asked.get('genre')) return route.continue()
    const from = Number(asked.get('cursor') ?? 0)
    const items = Array.from({ length: Math.min(3, 8 - from) }, (_, i) => ({
      id: 9000 + from + i, sku: `LONG${from + i}`, title: `Long ${from + i}`, artists: ['Nora Plume'], labels: ['Quiet Harbour'], genres: ['meadow'], styles: [],
      state: 'buy', price: { amount_minor: 1000, currency: 'EUR' }, format: '12"', image: null, has_audio: false, url: 'https://shop.invalid/',
    }))
    await route.fulfill({ json: { total: 8, items, next: from + 3 < 8 ? String(from + 3) : null, stale: false } })
  })
  await page.goto('/')
  await press(bar(page, 'In stock'))
  await press(page.getByRole('button', { name: 'Newest' }))
  await press(page.locator('[data-part="RecordRow"] button[data-sku]').first())
  const place = page.locator('[data-part="Stop"]')
  const sheet = place.locator('[data-part="RecordSheet"] h2')
  await expect(sheet).toHaveText('Long 0')
  const next = place.locator('[data-key="next"]')
  for (let i = 1; i < 6; i += 1) {
    await press(next)
    await expect(sheet).toHaveText(`Long ${i}`)
  }
  await page.reload()
  await expect(sheet).toHaveText('Long 5')
  for (let i = 6; i < 8; i += 1) {
    await press(next)
    await expect(sheet).toHaveText(`Long ${i}`)
  }
  await press(next)
  await expect(place).toContainText('Where next?')
})

/** The place Meadow with 30 records, 20 in its first page; `late` holds the others back. */
async function thirty(page, late) {
  await page.route('**/api/shop/in-stock?*genre=meadow*', async (route) => {
    const params = new URL(route.request().url()).searchParams
    const from = Number(params.get('cursor') ?? 0)
    const to = Math.min(from + Number(params.get('limit')), 30)
    if (from) await late
    const items = Array.from({ length: to - from }, (_, i) => ({
      id: 9000 + from + i, sku: `LONG${from + i}`, title: `Long ${from + i}`, artists: ['Nora Plume', 'Oskar Vell', 'Ada Stern'], labels: ['Quiet Harbour'], genres: ['meadow'], styles: [],
      state: 'buy', price: { amount_minor: 1000, currency: 'EUR' }, format: '12"', image: null, has_audio: false, url: 'https://shop.invalid/',
    }))
    await route.fulfill({ json: { total: 30, items, next: to < 30 ? String(to) : null, stale: false } })
  })
  await page.route('**/api/shop/live**', (route) => {
    const ids = new URL(route.request().url()).searchParams.get('ids').split(',').map(Number)
    const items = ids.map((id) => ({ id, sku: `LONG${id - 9000}`, state: 'buy', reason: null, price: { amount_minor: 1000, currency: 'EUR' } }))
    return route.fulfill({ json: { mode: 'on', checked_at: new Date().toISOString(), handoff: 'https://shop.invalid/?world_add=', items } })
  })
}

test('Next waits for the records of a place that are still on their way', async ({ page }) => {
  let send
  await thirty(page, new Promise((done) => { send = done }))
  await page.goto('/?genre=meadow')
  const place = page.locator('[data-part="Stop"]')
  const next = place.locator('[data-key="next"]')
  await expect(place.locator('[data-part="RecordSheet"]')).toContainText('Long 0')
  await expect(place.locator('.by')).toHaveText('Nora PlumeOskar Velland moreQuiet Harbour')
  for (let i = 0; i < 20; i += 1) await press(next)
  await expect(place.locator('.stop-wait')).toBeVisible()
  await expect(next).toHaveText('Next')
  await expect(next).toHaveAttribute('aria-disabled', 'true')
  await expect(place).not.toContainText('Where next?')
  send()
  await expect(place.locator('[data-part="RecordSheet"]')).toContainText('Long 20')
  await expect(place).toContainText('Record 21 of 30 in stock')
  await press(next)
  await expect(page).toHaveURL(/record=LONG21/)
  // A reload stands on the same record, with those before and after it.
  await page.reload()
  await expect(place).toContainText('Record 22 of 30 in stock')
  await press(next)
  await expect(page).toHaveURL(/record=LONG22/)
})

test('"Where next?" shows the places to go to, however many records the last one holds', async ({ page }) => {
  await thirty(page)
  await page.goto('/?genre=copper')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Copper')
  await page.goto('/?genre=meadow')
  const place = page.locator('[data-part="Stop"]')
  await expect(place).toContainText('Record 1 of 30 in stock')
  await press(page.locator('[data-part="TopBar"] .back').or(place.getByRole('button', { name: 'Close', exact: true })))
  await press(page.getByRole('button', { name: 'Where next?' }))
  const card = place.locator('.slot[data-front] [data-part="WhereNext"]')
  await expect(card).toContainText('Where next?')
  await page.waitForTimeout(500) // the next page of records would push the card away
  await expect(card).toContainText('Where next?')
  await page.reload()
  await expect(card).toContainText('Where next?')
  await press(place.locator('[data-key="previous"]'))
  await expect(place).toContainText('Record 20 of 30 in stock')
})

test('counts that do not arrive are not said to be nothing in stock', async ({ page }) => {
  let broken = true
  await page.route('**/api/shop/genres', (route) => (broken ? route.fulfill({ status: 503, body: '' }) : route.continue()))
  await page.goto('/')
  await press(bar(page, 'In stock'))
  const stock = page.locator('[data-part="StockPage"]')
  await expect(stock.getByRole('alert')).toContainText('This list did not load.')
  broken = false
  await press(stock.getByRole('button', { name: 'Try again' }))
  await expect(stock.getByRole('button', { name: 'See all 5 in Meadow' })).toBeVisible()
})

test('a moment without network on a list: the prices come back by themselves', async ({ page, context }) => {
  await page.goto('/')
  await press(bar(page, 'In stock'))
  await press(page.getByRole('button', { name: 'Newest' }))
  const stock = page.locator('[data-part="StockPage"]')
  await expect(stock).toContainText('36 records at YOYAKU, Paris')
  await context.setOffline(true)
  await expect(stock).toContainText('No prices right now. They come back by themselves.')
  await context.setOffline(false)
  await expect(stock).toContainText('36 records at YOYAKU, Paris')
  await expect(stock.locator('[data-part="RecordRow"]').first()).toContainText('€')
})

test('kept records: nothing is said before the shop has, then the price of today', async ({ page, shop }) => {
  await page.goto('/')
  await page.evaluate(() => localStorage.setItem('world-kept', JSON.stringify([
    { id: 1001, sku: 'ZZT001', title: 'First Light', artists: ['Nora Plume'], image: null },
    { id: 1008, sku: 'ZZT008', title: 'Held One', artists: ['Nora Plume'], image: null },
    { id: 9999, sku: 'NOWHERE', title: 'Gone One', artists: ['Nora Plume'], image: null },
  ])))
  await shop({ price: { id: 1001, amount_minor: 1300 } })
  await page.reload()
  let release
  const held = new Promise((done) => { release = done })
  await page.route('**/api/shop/live**', async (route) => { await held; await route.continue() })
  await press(page.getByRole('button', { name: 'Menu' }).first())
  await press(page.getByRole('button', { name: /Kept records/ }))
  const row = (sku) => page.locator(`[data-part="KeptPage"] li[data-sku="${sku}"]`)
  await expect(row('NOWHERE')).toContainText('Not available')
  await expect(row('ZZT001')).toContainText('First Light')
  await expect(row('ZZT001')).not.toContainText(/Not available|€/)
  release()
  await expect(row('ZZT001')).toContainText('€13.00')
  await expect(row('ZZT008')).toContainText('Held')
})

test('Back finds a strip of records where it was left', async ({ page }) => {
  await page.goto('/')
  await press(bar(page, 'In stock'))
  const strip = page.locator('ul[data-strip="meadow"]')
  await page.getByRole('button', { name: 'See all 5 in Meadow' }).scrollIntoViewIfNeeded() // it loads near the screen
  await expect(strip.locator('button').nth(3)).toBeAttached()
  await strip.evaluate((list) => { list.scrollLeft = 200 })
  await expect.poll(() => page.evaluate(() => window.history.state?.strips?.meadow ?? 0)).toBeGreaterThan(100)
  await press(strip.locator('button').nth(3))
  await expect(dock(page)).toBeVisible()
  await page.goBack()
  await expect.poll(() => strip.evaluate((list) => list.scrollLeft)).toBeGreaterThan(100)
})

test('the basket gives no price before the shop has', async ({ page }) => {
  await page.goto('/')
  await keep(page, ['ZZT001', 'ZZT011'])
  await page.evaluate(() => localStorage.setItem('world-basket', JSON.stringify(
    JSON.parse(localStorage.getItem('world-basket')).map((line) => ({ ...line, price: { amount_minor: 500, currency: 'EUR' } })),
  )))
  let release
  const held = new Promise((done) => { release = done })
  await page.route('**/api/shop/live**', async (route) => { await held; await route.continue() })
  await page.reload()
  await openBasket(page)
  await expect(basket(page).locator('li[data-sku]')).toHaveCount(2)
  await expect(basket(page).locator('button.buy')).toContainText('Checking stock')
  await expect(basket(page).locator('button.buy')).toHaveAttribute('aria-disabled', 'true')
  await expect(basket(page).locator('.tag')).toHaveCount(0)
  await expect(basket(page)).not.toContainText('€5')
  release()
  await expect(basket(page)).toContainText('First Light is now €10.00. It was €5.00.')
  await expect(basket(page).getByRole('button', { name: /Buy at €25\.00/ })).toBeVisible()
})

test('a list that is slow shows grey rows first', async ({ page }) => {
  let release
  const gate = new Promise((done) => { release = done })
  await page.route('**/api/shop/in-stock**', async (route) => { await gate; await route.continue() })
  await page.goto('/')
  await press(bar(page, 'In stock'))
  await press(page.getByRole('button', { name: 'Newest' }))
  await expect(page.locator('.grey-rows li').first()).toBeVisible()
  release()
  await expect(page.locator('[data-part="RecordRow"]').first()).toBeVisible()
})

test('search gives the records of the shop, and one opens with its Buy', async ({ page }) => {
  await page.goto('/')
  await press(bar(page, 'Search'))
  await page.locator('[data-part="Page"] input').fill('kitchen')
  const results = page.locator('[data-part="RecordResults"]')
  await expect(results).toContainText('Records at YOYAKU')
  await press(results.locator('button[data-sku]').filter({ hasText: /Kitchen Songs/ }))
  await expect(page.locator('[data-part="RecordSheet"] h2')).toHaveText('Kitchen Songs')
  await expect(page.locator('[data-part="RecordSheet"]')).toContainText('No hill for this record yet. The shop files it under Folk.')
  await expect(dock(page).locator('button.buy')).toBeVisible()
})

test('one record in the basket leaves in one tap, is marked on return, and can be taken out', async ({ page, request }) => {
  await page.goto('/?genre=deepquay&record=ZZT001')
  await press(dock(page).getByRole('button', { name: '+ Basket' }))
  await press(dock(page).getByRole('button', { name: 'In basket' }))
  await expect(basket(page)).toContainText('First Light')
  await press(basket(page).getByRole('button', { name: /Buy 1 record/ }))
  await expect(page.getByTestId('handoff-ids')).toHaveText('1001')
  await page.goBack()
  await expect(basket(page)).toContainText('You already left for yoyaku.io with this basket. Ordered there? Then empty this basket.')
  await keep(page, ['ZZT001', 'ZZT-002', 'ZZT011'])
  await page.reload()
  await expect(basket(page)).toContainText('You left for yoyaku.io with 1 record. Ordered there? Take it out first.')
  await expect(basket(page).locator('li[data-sku="ZZT001"]')).toContainText(/You left for yoyaku\.io at/)
  await press(basket(page).getByRole('button', { name: 'Take it out' }))
  await expect(basket(page).locator('li[data-sku]')).toHaveCount(2)
  const undo = basket(page).getByRole('button', { name: 'Undo' })
  await expect(undo).toBeFocused()
  await press(undo)
  await expect(basket(page).locator('li[data-sku]')).toHaveCount(3)
  await expect(basket(page).locator('li[data-sku="ZZT001"]')).toContainText(/You left for yoyaku\.io at/)
  expect(await handoffs(request)).toHaveLength(1)
  await expect(basket(page).locator('li[data-sku="ZZT001"] button.line-open')).toBeFocused() // never its cross
})

test('the basket says what has sold and what costs more before anything leaves', async ({ page, request, shop }) => {
  await page.goto('/')
  await keep(page, ['ZZT001', 'ZZT-002', 'ZZT011'])
  await arrive(page)
  const checked = page.waitForResponse((r) => r.url().includes('/api/shop/live'))
  await openBasket(page)
  await checked // the basket asked the shop before anything changes there
  await expect(basket(page).getByRole('button', { name: /Buy 3 records/ })).toBeVisible()
  await shop({ sell_out: 1002, price: { id: 1001, amount_minor: 2200 } })
  await press(basket(page).locator('button.buy'))
  await expect(basket(page)).toContainText('One record has sold. The other 2 are still here.')
  await expect(basket(page)).toContainText('First Light is now €22.00. It was €10.00. Nothing was sent yet.')
  await expect(basket(page).locator('li[data-sku="ZZT-002"]')).toContainText('Sold out, not in your total')
  await expect(basket(page).locator('.basket-foot')).toContainText('€37.00')
  expect(await handoffs(request)).toHaveLength(0)
  await press(basket(page).getByRole('button', { name: /Buy at €37\.00/ }))
  await expect(page.getByTestId('handoff-ids')).toHaveText('1001,1011')
})

test('a new price alone is said in the basket, and only the new total leaves', async ({ page, request, shop }) => {
  await page.goto('/')
  await keep(page, ['ZZT001', 'ZZT011'])
  await arrive(page)
  // The basket asks the shop when it opens: the price changes only once it has its answer.
  const checked = page.waitForResponse((r) => r.url().includes('/api/shop/live'))
  await openBasket(page)
  await checked
  await expect(basket(page).getByRole('button', { name: /Buy 2 records/ })).toBeVisible()
  await shop({ price: { id: 1001, amount_minor: 2200 } })
  await press(basket(page).locator('button.buy'))
  await expect(basket(page)).toContainText('First Light is now €22.00. It was €10.00. Nothing was sent yet.')
  expect(await handoffs(request)).toHaveLength(0)
  await press(basket(page).getByRole('button', { name: /Buy at €37\.00/ }))
  await expect(page.getByTestId('handoff-ids')).toHaveText('1001,1011')
})

test('on arrival, the number beside Basket leaves out what sold since', async ({ page, shop }) => {
  await page.goto('/')
  await keep(page, ['ZZT001', 'ZZT-002'])
  await shop({ sell_out: 1002 })
  await page.reload()
  await expect(bar(page, /^Basket/)).toHaveAccessibleName(/\b1 record$/)
  await openBasket(page)
  await expect(basket(page)).toContainText('One record has sold.')
})

test('a silent shop keeps the basket, shows no price and no Buy', async ({ page, shop }) => {
  await page.goto('/')
  await keep(page, ['ZZT001', 'ZZT011'])
  await shop({ error: 500 })
  await page.reload()
  await openBasket(page)
  await expect(basket(page)).toContainText('The shop is not answering. Your basket is kept on this device.')
  await expect(basket(page).locator('li[data-sku]')).toHaveCount(2)
  await expect(basket(page)).not.toContainText('€1')
  await expect(basket(page).locator('button.buy')).toHaveCount(0)
  await shop({ error: null })
  await press(basket(page).getByRole('button', { name: 'Try again' }))
  await expect(basket(page).getByRole('button', { name: /Buy 2 records/ })).toBeVisible()
})

test('a 21st record is explained and not added', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => localStorage.setItem('world-basket', JSON.stringify(Array.from({ length: 20 }, (_, i) => ({
    id: 5000 + i, sku: `OLD${i}`, title: `Old ${i}`, artists: ['Nora Plume'], price: null, image: null,
  })))))
  await page.goto('/?genre=deepquay&record=ZZT001')
  await press(dock(page).getByRole('button', { name: '+ Basket' }))
  await expect(dock(page).getByRole('alert'))
    .toHaveText('Your basket is full. It holds 20 records. Send them, or take one out.')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('world-basket')).length)).toBe(20)
})

test('two tabs add to one basket and no line is lost', async ({ page, context }) => {
  await page.goto('/?genre=deepquay&record=ZZT001')
  const other = await context.newPage()
  await other.goto('/?genre=openmeadow&record=ZZT011')
  await press(dock(other).getByRole('button', { name: '+ Basket' }))
  await press(dock(page).getByRole('button', { name: '+ Basket' }))
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('world-basket')).map((l) => l.sku).sort())
  expect(await kept()).toEqual(['ZZT001', 'ZZT011'])
  await other.close()
})

test('an empty basket says how to fill it', async ({ page }) => {
  await page.goto('/')
  await openBasket(page)
  await expect(basket(page)).toContainText('Nothing here yet. “+ Basket” beside Buy keeps a record while you walk on.')
  await press(basket(page).getByRole('button', { name: 'See records in stock' }))
  await expect(page.locator('[data-part="StockPage"]')).toBeVisible()
})
