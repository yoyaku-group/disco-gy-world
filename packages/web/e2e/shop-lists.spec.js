// "In stock", search results and the small basket, as a visitor uses them.
import { expect, SHOP, test } from './fixtures.js'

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
  await press(place.locator('[data-part="RecordRow"] button').nth(1))
  await expect(dock(page).locator('button.buy')).toBeVisible()
  await expect(page.locator('.stop-head h1')).toHaveText('Meadow')
})

test('a record taken from a list of the shop stands in front', async ({ page }) => {
  await page.goto('/')
  await press(bar(page, 'In stock'))
  await press(page.getByRole('button', { name: 'Newest' }))
  const row = page.locator('[data-part="RecordRow"]').nth(2)
  const title = await row.locator('b').textContent()
  await press(row.locator('button'))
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
  await press(results.getByRole('button', { name: /Kitchen Songs/ }))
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
  await expect(basket(page)).toContainText('Already sent to yoyaku.io. Ordered there? Then empty this basket.')
  await keep(page, ['ZZT001', 'ZZT-002', 'ZZT011'])
  await page.reload()
  await expect(basket(page)).toContainText('1 record already sent to yoyaku.io. Ordered there? Take it out first.')
  await expect(basket(page).locator('li[data-sku="ZZT001"]')).toContainText(/Sent to yoyaku\.io at/)
  await press(basket(page).getByRole('button', { name: 'Take it out' }))
  await expect(basket(page).locator('li[data-sku]')).toHaveCount(2)
  const undo = basket(page).getByRole('button', { name: 'Undo' })
  await expect(undo).toBeFocused()
  await press(undo)
  await expect(basket(page).locator('li[data-sku]')).toHaveCount(3)
  await expect(basket(page).locator('li[data-sku="ZZT001"]')).toContainText(/Sent to yoyaku\.io at/)
  expect(await handoffs(request)).toHaveLength(1)
})

test('the basket says what has sold and what costs more before anything leaves', async ({ page, request, shop }) => {
  await page.goto('/')
  await keep(page, ['ZZT001', 'ZZT-002', 'ZZT011'])
  await page.reload()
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
  await page.reload()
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
