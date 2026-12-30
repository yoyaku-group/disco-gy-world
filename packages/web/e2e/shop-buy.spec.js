// From the sheet of a record to the handoff address of the pretend shop: one tap, the
// right record, and a sentence for every reason not to send anything.
import { expect, inFront, SHOP, test } from './fixtures.js'

const FIRST = '/?genre=deepquay&record=ZZT001' // "First Light", €10.00

/** A finger where there is a touch screen, a click elsewhere. */
const press = (locator) => (test.info().project.use.hasTouch ? locator.tap() : locator.click())

const dock = (page) => page.locator('[data-part="RecordDock"]')
const buy = (page) => dock(page).locator('button.buy')
const handoffs = async (request) => (await (await request.get(`${SHOP}/__control`)).json()).handoffs

async function openSheet(page, address = FIRST) {
  const live = page.waitForResponse((r) => r.url().includes('/api/shop/live'))
  await page.goto(address)
  await live
  await expect(dock(page)).toBeVisible()
}

test('one tap leaves for yoyaku.io with the record on the sheet', async ({ page, request }) => {
  const asked = []
  page.on('request', (r) => { if (r.url().includes('/api/shop/live')) asked.push(r.url()) })
  await openSheet(page)
  expect(asked[0]).toContain('ids=1001') // read when the sheet opens
  await expect(dock(page)).toContainText('€10.00')
  await expect(dock(page)).toContainText('French VAT included. Delivery from €4.50 in France')
  await expect(buy(page)).toContainText('You pay on yoyaku.io')
  await expect(inFront(page, 'RecordSleeve').locator('img')).toHaveAttribute('src', `${SHOP}/cover/1001.svg`)
  const before = asked.length
  await press(buy(page))
  await expect(page.getByTestId('handoff-ids')).toHaveText('1001')
  await expect(page.getByTestId('handoff-goes-to')).toHaveText('checkout')
  await expect(page.getByTestId('handoff-key')).toHaveText('none')
  expect(asked.length).toBeGreaterThan(before) // read again just before leaving
  expect(await handoffs(request)).toHaveLength(1)
})

/** The rows of pixels, in the middle of the delivery link, where a tap opens it. */
const reach = async (link) => {
  await link.scrollIntoViewIfNeeded()
  return link.evaluate((a) => {
    const box = a.getBoundingClientRect()
    const x = box.left + box.width / 2
    let rows = 0
    for (let y = Math.floor(box.top) - 60; y < box.bottom + 60; y += 1) {
      if (document.elementFromPoint(x, y)?.closest('a') === a) rows += 1
    }
    return rows
  })
}

test('a finger can open the delivery prices, beside a price and above a list', async ({ page }) => {
  await openSheet(page)
  expect(await reach(dock(page).getByRole('link', { name: /^Delivery from/ }))).toBeGreaterThanOrEqual(44)
  await page.goto('/')
  await press(page.locator('[data-part="BottomBar"]').getByRole('button', { name: 'In stock' }))
  await press(page.getByRole('button', { name: 'Newest' }))
  await expect(page.locator('[data-part="RecordRow"]').first()).toBeVisible()
  expect(await reach(page.locator('[data-part="StockPage"] [data-part="PriceLine"] a'))).toBeGreaterThanOrEqual(44)
})

test('two taps send once', async ({ page, request }) => {
  await openSheet(page)
  // The check is held back until the second tap has landed.
  let release
  const held = new Promise((done) => { release = done })
  await page.route('**/api/shop/live**', async (route) => { await held; await route.continue() })
  await press(buy(page))
  await expect(buy(page)).toContainText('Checking stock')
  await buy(page).dispatchEvent('click')
  release()
  await expect(page.getByTestId('handoff-ids')).toHaveText('1001')
  expect(await handoffs(request)).toHaveLength(1)
})

test('the button says what is under way: the stock is checked, then yoyaku.io opens', async ({ page }) => {
  await openSheet(page)
  let answer
  const checked = new Promise((done) => { answer = done })
  await page.route('**/api/shop/live**', async (route) => { await checked; await route.continue() })
  let arrive
  const shop = new Promise((done) => { arrive = done })
  await page.route((url) => url.searchParams.has('world_add'), async (route) => { await shop; await route.continue() })
  // While a page leaves, Playwright cannot ask it anything: the button itself tells what it says.
  const said = []
  page.on('console', (message) => said.push(message.text()))
  await buy(page).evaluate((button) => {
    const tell = () => console.log(`Buy, ${button.getAttribute('aria-disabled')}: ${button.textContent}`)
    new MutationObserver(tell).observe(button, { attributes: true, characterData: true, childList: true, subtree: true })
  })
  await press(buy(page))
  await expect(buy(page)).toContainText('Still checking')
  answer()
  await expect.poll(() => said.at(-1)).toMatch(/^Buy, true: Opening yoyaku\.io/)
  arrive()
  await expect(page.getByTestId('handoff-ids')).toHaveText('1001')
})

test('Back shows the same record, and neither Back nor a reload sends again', async ({ page, request }) => {
  await openSheet(page)
  await press(dock(page).getByRole('button', { name: '+ Basket' }))
  await press(buy(page))
  await expect(page.getByTestId('handoff-ids')).toHaveText('1001')
  await page.goBack()
  await expect(page.locator('[data-part="RecordSheet"] h2')).toHaveText('First Light')
  await expect(dock(page)).toContainText(/You left for yoyaku\.io at \d\d:\d\d\./)
  await expect(buy(page)).toContainText('Buy')
  await page.reload()
  await expect(dock(page)).toContainText(/You left for yoyaku\.io at/)
  await expect(dock(page).getByRole('button', { name: 'In basket' })).toBeVisible()
  expect(await handoffs(request)).toHaveLength(1)
})

test('a record already sent, then dearer, is not said to have never been sent', async ({ page, request, shop }) => {
  await openSheet(page)
  await press(buy(page))
  await expect(page.getByTestId('handoff-ids')).toHaveText('1001')
  const live = page.waitForResponse((r) => r.url().includes('/api/shop/live'))
  await page.goBack()
  await live
  await expect(dock(page)).toContainText(/You left for yoyaku\.io at/)
  await shop({ price: { id: 1001, amount_minor: 1200 } })
  await press(buy(page))
  await expect(dock(page).getByRole('alert'))
    .toHaveText('The price has changed: €12.00 instead of €10.00. Nothing was sent this time.')
  expect(await handoffs(request)).toHaveLength(1)
})

test('a new price is shown before anything is sent', async ({ page, request, shop }) => {
  await openSheet(page)
  await shop({ price: { id: 1001, amount_minor: 1200 } })
  await press(buy(page))
  await expect(dock(page).getByRole('alert'))
    .toHaveText('The price has changed: €12.00 instead of €10.00. Nothing was sent yet.')
  expect(await handoffs(request)).toHaveLength(0)
  await expect(buy(page)).toContainText('Buy at €12.00')
  await press(buy(page))
  await expect(page.getByTestId('handoff-ids')).toHaveText('1001')
})

const REFUSED = [
  ['sold at the tap', { sell_out: 1001 }, 'Just sold. It went while you were here. Nothing was sent.', 'Sold out', 'See it on yoyaku.io'],
  ['held at the tap', { state: { id: 1001, state: 'unavailable', reason: 'held' } }, 'It cannot be bought right now. Nothing was sent.', 'Held right now', 'See it on yoyaku.io'],
  ['hidden at the tap', { state: { id: 1001, state: 'unavailable', reason: 'hidden' } }, 'It cannot be bought right now. Nothing was sent.', 'Not available right now', 'Open yoyaku.io'],
]
for (const [name, order, notice, row, link] of REFUSED) {
  test(`a record ${name} is not sent, and says why`, async ({ page, request, shop }) => {
    await openSheet(page)
    await shop(order)
    await press(buy(page))
    const said = dock(page).locator('.notice')
    await expect(said).toHaveText(notice)
    await expect(said).toBeFocused()
    await expect(dock(page)).toContainText(row)
    await expect(dock(page).getByRole('link', { name: link })).toBeVisible()
    await expect(buy(page)).toHaveCount(0)
    expect(await handoffs(request)).toHaveLength(0)
  })
}

const NOT_FOR_SALE_HERE = [
  ['to reserve', '/?genre=copper&record=ZZT005', ['To reserve', '€12.00, French VAT included', 'Reserve on yoyaku.io']],
  ['on pre-order', '/?genre=darktunnel&record=ZZT006', ['Pre-order', '€12.50, French VAT included', 'Pre-order on yoyaku.io']],
  ['coming soon', '/?genre=signal&record=ZZT007', ['Coming soon', 'Not out yet', 'See it on yoyaku.io']],
  ['held', '/?genre=copperacid&record=ZZT008', ['Held right now', 'Every copy is in somebody’s order', 'See it on yoyaku.io']],
]
for (const [name, address, words] of NOT_FOR_SALE_HERE) {
  test(`a record ${name} has its words and no Buy`, async ({ page }) => {
    await openSheet(page, address)
    for (const text of words) await expect(dock(page)).toContainText(text)
    await expect(buy(page)).toHaveCount(0)
  })
}

test('a slow shop says so, then the visitor leaves', async ({ page }) => {
  await openSheet(page)
  // The check is held back until the button has said that it takes long (2.5 s).
  let release
  const held = new Promise((done) => { release = done })
  await page.route('**/api/shop/live**', async (route) => { await held; await route.continue() })
  await press(buy(page))
  await expect(buy(page)).toContainText('Checking stock')
  await expect(buy(page)).toContainText('Still checking')
  release()
  await expect(page.getByTestId('handoff-ids')).toHaveText('1001')
})

test('a shop that does not answer: nothing is sent, no price is shown, and it comes back', async ({ page, request, shop }) => {
  await openSheet(page)
  await shop({ error: 500 })
  await press(buy(page))
  await expect(dock(page).locator('.notice'))
    .toHaveText('The shop did not answer. Nothing was sent. The price comes back here as soon as it does.')
  await expect(dock(page)).toContainText('No price right now')
  await expect(dock(page)).toContainText('The shop is not answering')
  await expect(dock(page)).not.toContainText('€')
  await expect(buy(page)).toHaveCount(0)
  expect(await handoffs(request)).toHaveLength(0)
  await shop({ error: null })
  await expect(buy(page)).toBeVisible() // asked again by itself, 15 s later
  await expect(dock(page).locator('.notice')).toHaveCount(0)
})

test('an old catalogue gives no price and no Buy', async ({ page, shop }) => {
  await openSheet(page)
  await shop({ written: 7200 })
  await expect.poll(async () => (await (await page.request.get('/api/shop/status')).json()).catalogue.stale).toBe(true)
  await page.reload()
  await expect(dock(page)).toContainText('No price right now')
  await expect(dock(page)).not.toContainText('€')
  await expect(buy(page)).toHaveCount(0)
})

test('offline: the sheet says so, and the price is back with the network', async ({ page, context }) => {
  await openSheet(page)
  await context.setOffline(true)
  await expect(dock(page)).toContainText('No price right now')
  await expect(dock(page)).toContainText('You are offline')
  await context.setOffline(false)
  await expect(buy(page)).toBeVisible()
})

test('shop switched off: listening here, no price and no Buy', async ({ page, shop }) => {
  await shop({ mode: 'off' })
  await expect.poll(async () => (await (await page.request.get('/api/shop/status')).json()).mode).toBe('off')
  await page.goto(FIRST)
  await expect(dock(page)).toContainText('Listening here')
  await expect(dock(page)).toContainText('Price and stock are on yoyaku.io')
  await expect(dock(page)).not.toContainText('€')
  await expect(buy(page)).toHaveCount(0)
})

test('shop switched off: the first drawing knows it, and nothing appears to be taken away', async ({ page, shop }) => {
  await shop({ mode: 'off' })
  await expect.poll(async () => (await (await page.request.get('/api/shop/status')).json()).mode).toBe('off')
  // The screen is drawn once the map is here: what the shop says has come before.
  await page.route('**/data/map.json*', async (route) => {
    await new Promise((done) => setTimeout(done, 400))
    await route.continue()
  })
  await page.addInitScript(() => {
    window.drawn = []
    new MutationObserver(() => {
      const line = document.querySelector('.stop-line')?.textContent
      if (!line) return
      const now = `${line} ${!!document.querySelector('[data-part="TopBar"] [aria-label^="Basket"]')} ${!!document.querySelector('[data-part="RecordDock"]')?.textContent.includes('Listening here')}`
      if (now !== window.drawn.at(-1)) window.drawn.push(now)
    }).observe(document, { childList: true, subtree: true, characterData: true })
  })
  await page.goto('/?genre=meadow')
  await expect(dock(page)).toContainText('Listening here')
  await page.waitForLoadState('networkidle')
  expect(await page.evaluate(() => window.drawn)).toEqual([expect.stringMatching(/^Record 1 of \d+ArchiveSee all false true$/)])
})

test('preview: closed without the key, open with it, and the key goes along', async ({ page, shop }) => {
  await shop({ mode: 'preview' })
  await expect.poll(async () => (await (await page.request.get('/api/shop/status')).json()).mode).toBe('preview')
  await page.goto(FIRST)
  await expect(dock(page)).toContainText('Listening here')
  await expect(buy(page)).toHaveCount(0)

  await page.goto('about:blank')
  await openSheet(page, `${FIRST}#preview=test-preview-key`)
  await press(buy(page))
  await expect(page.getByTestId('handoff-key')).toHaveText('received')
  await expect(page.getByTestId('handoff-goes-to')).toHaveText('checkout')

  // "Leave", in the menu, closes the shop on this device again.
  await page.goto('/')
  await press(page.locator('[data-part="TopBar"]').getByRole('button', { name: 'Menu' }))
  await press(page.locator('[data-part="MenuPage"]').getByRole('button', { name: 'Leave' }))
  await page.goto(FIRST)
  await expect(dock(page)).toContainText('Listening here')
  await expect(buy(page)).toHaveCount(0)
})

test('a link to a record the shop does not have says it left', async ({ page }) => {
  await page.goto('/?record=ZZT999')
  await expect(page.locator('[data-part="Note"]')).toHaveText('That record is no longer in the shop.')
})

test('the dock sticks under a short title and takes its place under a very long one', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await openSheet(page)
  const dockBox = page.locator('[data-part="RecordSheet"] > .dock')
  await expect(dockBox).toHaveCSS('position', 'sticky')
  const long = 'A very long title that keeps going '.repeat(12)
  await page.route('**/api/shop/in-stock**', async (route) => {
    const response = await route.fetch()
    const data = await response.json()
    await route.fulfill({ response, json: { ...data, items: data.items.map((r) => ({ ...r, title: long })) } })
  })
  await page.reload()
  await expect(page.locator('[data-part="RecordSheet"] h2')).toHaveText(long.trim())
  await expect(dockBox).toHaveCSS('position', 'static')
})
