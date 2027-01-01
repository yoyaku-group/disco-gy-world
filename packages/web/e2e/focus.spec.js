// The focus never falls on nothing: the buttons under a record keep it from one record to
// the next, and when Next goes on to another place.
import { expect, test } from './fixtures.js'

const next = (page) => page.locator('[data-part="StopNav"] [data-key="next"]')
const title = (page) => page.locator('[data-part="RecordSheet"] h2')
// The API reads the pretend shop a moment after the servers start.
const open = async (page) => {
  await expect.poll(async () => (await (await page.request.get('/api/shop/status')).json()).catalogue?.on_sale).toBeGreaterThan(0)
  await page.goto('/?genre=meadow')
}

test('Next keeps the focus from one record to the next, and into the next place', async ({ page }) => {
  await open(page)
  await expect(title(page)).toBeVisible()
  const place = page.locator('[data-part="Stop"] h1')
  await expect(place).toHaveText('Meadow')
  await next(page).focus()
  let before = await title(page).textContent()
  for (let step = 0; step < 3; step += 1) {
    await page.keyboard.press('Enter')
    await expect(title(page)).not.toHaveText(before)
    await expect(next(page)).toBeFocused()
    before = await title(page).textContent()
  }
  // On past the last record, the tracks and the end card, to the place that follows.
  await expect.poll(async () => {
    if ((await place.textContent()) !== 'Meadow') return true
    await page.keyboard.press('Enter')
    await expect(next(page)).toBeFocused()
    return false
  }, { intervals: [300] }).toBe(true)
  await expect(next(page)).toBeFocused()
  // Heard without looking: the place and what is in front.
  await expect(page.locator('body > [role="status"].sr')).toContainText(`${await place.textContent()}`)
})

test('the arrows keep the focus on the heart', async ({ page }) => {
  await open(page)
  await expect(title(page)).toBeVisible()
  const heart = page.locator('[data-part="RecordSheet"] [data-part="KeepButton"]')
  await heart.focus()
  const before = await title(page).textContent()
  await page.keyboard.press('ArrowRight')
  await expect(title(page)).not.toHaveText(before)
  await expect(heart).toBeFocused()
})

test('when the selection starts to play the focus is on the name of the place', async ({ page }) => {
  // A selection of one track: the end card stays beside it, set aside, not taken away.
  await page.route('**/data/genres.json*', async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    json.genres.darktunnel.records = json.genres.darktunnel.records.slice(0, 1)
    await route.fulfill({ response, json })
  })
  await page.goto('/?genre=darktunnel') // nothing to buy there: the end card offers our selection
  const hear = page.getByRole('button', { name: 'Hear the selection' })
  await hear.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.youtube-frame')).toBeVisible()
  await expect(page.locator('[data-part="Stop"] h1')).toBeFocused()
})

test('a button on a card that is set aside gives the focus to the name of the place', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('world-youtube-choice',
    JSON.stringify({ choice: 'no', at: '2026-01-01T00:00:00Z', text: 1 })))
  await page.goto('/?genre=darktunnel')
  await page.getByRole('button', { name: 'Hear the selection' }).click()
  const card = page.locator('.slot[data-front] .sel-drawn').getByRole('button', { name: 'Change my choice' })
  await card.focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.slot[data-front]')).toHaveCount(1)
  await expect(page.locator('[data-part="Stop"] h1')).toBeFocused()
})

test('a row of the end card gives the focus to the name of the place when the card is set aside', async ({ page }) => {
  await open(page)
  await expect(title(page)).toBeVisible()
  const row = page.locator('.slot[data-front] [data-part="WhereNext"] button').first()
  await expect.poll(async () => {
    if (await row.count()) return true
    await next(page).click()
    return false
  }, { intervals: [300] }).toBe(true)
  await row.focus()
  await page.keyboard.press('ArrowLeft')
  await expect(title(page)).toBeVisible()
  await expect(page.locator('[data-part="Stop"] h1')).toBeFocused()
})

/** Whether what has the focus stands clear of a bar that sticks to the bottom. */
const clear = () => {
  const focused = document.activeElement
  const bar = document.querySelector('[data-part="Stop"] .dock, .basket-foot')
  if (!bar || getComputedStyle(bar).position !== 'sticky' || bar.contains(focused)) return true
  const a = focused.getBoundingClientRect()
  const b = bar.getBoundingClientRect()
  return a.bottom <= b.top + 1 || a.top >= b.bottom - 1
}

/** Two pictures later: what follows the focus has moved by then. */
const moved = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))

test('what has the focus is not hidden under the dock or under the basket total', async ({ page }) => {
  const down = async (times) => {
    for (let i = 0; i < times; i += 1) {
      await page.keyboard.press('Tab')
      await expect.poll(() => page.evaluate(clear), { timeout: 5000 }).toBe(true)
    }
  }
  await open(page) // down the sheet of a record, past its tracks and links
  await expect(title(page)).toBeVisible()
  await next(page).focus()
  await down(6)
  const size = page.viewportSize()
  await page.setViewportSize({ width: 844, height: 390 }) // held sideways: the sheet scrolls
  await next(page).focus()
  await down(6)
  await page.setViewportSize(size)
  await page.evaluate(() => localStorage.setItem('world-basket', JSON.stringify(Array.from({ length: 8 }, (_, i) => ({
    id: 1012 + i, sku: `ZZT${String(12 + i).padStart(3, '0')}`, title: `Untitled Study ${i + 1}`, artists: ['Nora Plume'], price: null, image: null,
  })))))
  await page.goto('/')
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /^Basket/ }).click()
  await expect(page.locator('.basket-foot .buy')).toBeVisible()
  await page.locator('.page h1').focus()
  await down(16) // every line and its cross
})

test('Back from a place opened with Enter on the map returns the focus to the map', async ({ page }) => {
  await page.goto('/')
  const map = page.locator('.world-overlay')
  await map.focus()
  await page.keyboard.press('ArrowRight') // the middle of the map is now a place, and it is said
  await expect(page.locator('body > [role="status"].sr')).not.toBeEmpty()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-part="Stop"] h1')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-part="HomePanel"]')).toBeVisible()
  await expect(map).toBeFocused()
})

test('a focus inside the dock or the basket total leaves the screen where it is', async ({ page }) => {
  const scrolled = (selector) => page.locator(selector).evaluate((screen) => screen.scrollTop)
  const focus = (selector) => page.locator(selector).evaluate((control) => control.focus())
  await page.goto('/?genre=deepquay&record=ZZT001')
  const add = '[data-part="RecordDock"] button.add'
  await expect(page.locator(add)).toBeVisible()
  await moved(page) // the sheet has risen
  await focus(add)
  await expect(page.locator(add)).toBeFocused()
  await page.keyboard.press('Tab') // on to Buy
  await expect(page.locator('[data-part="RecordDock"] button.buy')).toBeFocused()
  await focus('[data-part="StopNav"] [data-key="next"]')
  await moved(page)
  expect(await scrolled('[data-part="Stop"]')).toBe(0)
  await page.evaluate(() => localStorage.setItem('world-basket', JSON.stringify(Array.from({ length: 8 }, (_, i) => ({
    id: 1012 + i, sku: `ZZT${String(12 + i).padStart(3, '0')}`, title: `Untitled Study ${i + 1}`, artists: ['Nora Plume'], price: null, image: null,
  })))))
  await page.goto('/')
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /^Basket/ }).click()
  await expect(page.locator('.basket-foot .buy')).toBeVisible()
  await focus('.basket-foot .buy')
  await expect(page.locator('.basket-foot .buy')).toBeFocused()
  await moved(page)
  expect(await scrolled('.layer:has(.basket-foot)')).toBe(0)
})

test('a record opened from the search stands at the top of its place', async ({ page }) => {
  await open(page)
  await expect(title(page)).toBeVisible()
  await page.getByRole('button', { name: 'Search', exact: true }).click() // the bar at the foot, or at the top
  await page.locator('#search-field').fill('study 3')
  await page.locator('[data-part="RecordResults"] button').first().click()
  await expect(page.locator('[data-part="RecordDock"]')).toBeVisible()
  await moved(page)
  await expect(page.locator('[data-part="Stop"] h1')).toBeFocused()
  expect(await page.locator('[data-part="Stop"]').evaluate((screen) => screen.scrollTop)).toBe(0)
})
