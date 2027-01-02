// The phone: on short, narrow and turned screens nothing that is needed is covered,
// cut or left out.
import { Buffer } from 'node:buffer'
import { expect, test } from './fixtures.js'
import { places, ready } from './views3d-tools.js'

const press = (locator) => (test.info().project.use.hasTouch ? locator.tap() : locator.click())
const part = (page, name) => page.locator(`[data-part="${name}"]`)
const size = (page, width, height) => page.setViewportSize({ width, height })

/** The element itself is what a finger would touch in its middle. */
const uncovered = (locator) => locator.evaluate((el) => {
  const box = el.getBoundingClientRect()
  const found = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
  return !!found && el.contains(found)
})

// Thirty seconds of silence: an excerpt that is still playing when we look.
function excerpt() {
  const samples = 240_000
  const wav = Buffer.alloc(44 + samples, 128)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + samples, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(8000, 28)
  wav.writeUInt16LE(1, 32)
  wav.writeUInt16LE(8, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples, 40)
  return wav
}

test.beforeEach(async ({ page }) => {
  await page.route('https://shop-audio.invalid/**', (route) => route.fulfill({
    body: excerpt(), contentType: 'audio/wav', headers: { 'access-control-allow-origin': '*' },
  }))
})

test('on the smallest phone an open record keeps Play and Next on screen', async ({ page }) => {
  await size(page, 320, 568)
  await page.goto('/?genre=deepquay&record=ZZT001')
  await expect(part(page, 'RecordSheet').locator('h2')).toHaveText('First Light')
  await expect(part(page, 'PlayButton')).toBeInViewport({ ratio: 1 })
  await expect(page.locator('[data-part="StopNav"] [data-key="next"]')).toBeInViewport({ ratio: 1 })
})

test('the artist and label row takes no tap from the track line under it', async ({ page }) => {
  await size(page, 390, 844)
  // A browser that holds the sound until a tap on the excerpt itself.
  await page.addInitScript(() => {
    const play = window.HTMLMediaElement.prototype.play
    window.HTMLMediaElement.prototype.play = function () {
      if (this.src.startsWith('http')) return Promise.reject(new DOMException('held', 'NotAllowedError'))
      return play.call(this)
    }
  })
  await page.goto('/?genre=deepquay&record=ZZT001')
  // Clicked from the page itself: a tap would first scroll the dock into view.
  await part(page, 'PlayButton').evaluate((el) => el.click())
  const tap = page.locator('.track-line').getByRole('button', { name: 'Tap to play' })
  await expect(tap).toBeVisible()
  const top = await tap.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const found = document.elementFromPoint(box.x + box.width / 2, box.y + 3)
    return !!found && el.contains(found)
  })
  expect(top).toBe(true)
})

test('behind an open place the map of a phone shows no name and no sleeve', async ({ page }) => {
  await size(page, 390, 844)
  await page.goto('/')
  await ready(page)
  await expect.poll(async () => (await places(page))?.words.length).toBeGreaterThan(0)
  await page.goto('/?genre=deepquay')
  await ready(page)
  await expect(part(page, 'RecordSheet')).toBeVisible()
  await expect.poll(async () => {
    const now = await places(page)
    return now && !now.flying ? now.words.length + now.sleeves : null
  }).toBe(0)
})

test('a card of the selection keeps its button on a short phone', async ({ page }) => {
  await size(page, 390, 664)
  await page.addInitScript(() => window.localStorage.setItem('world-youtube-choice',
    JSON.stringify({ choice: 'no', at: '2026-01-01T00:00:00Z', text: 1 })))
  await page.goto('/?genre=saltdisco')
  await press(page.getByRole('button', { name: 'Hear the selection' }))
  const play = page.getByRole('button', { name: 'Change my choice' })
  await expect(play).toBeVisible()
  await expect.poll(() => uncovered(play)).toBe(true)
})

test('held sideways, the player stands above the tabs beside the map and after them on a page', async ({ page }) => {
  await size(page, 844, 390)
  await page.goto('/?genre=deepquay&record=ZZT001')
  await press(part(page, 'PlayButton'))
  await expect(part(page, 'PlayButton')).toHaveAttribute('aria-label', 'Pause')
  await press(page.locator('[data-part="TopBar"] .back'))
  const strip = part(page, 'PlayerStrip')
  const tabs = page.locator('.app-bottom .bar')
  await expect(strip.locator('.strip-title')).toContainText('First Light')
  await expect.poll(async () => (await strip.boundingBox()).y + (await strip.boundingBox()).height
    - (await tabs.boundingBox()).y).toBeLessThanOrEqual(1)
  // The sentence makes room, the buttons of the home panel stay.
  await expect(part(page, 'HomePanel').locator('.home-acts').getByRole('button').first()).toBeVisible()
  await press(tabs.getByRole('button', { name: 'In stock' }))
  await expect(part(page, 'StockPage')).toBeVisible()
  await expect.poll(async () => (await strip.boundingBox()).x - (await tabs.boundingBox()).x
    - (await tabs.boundingBox()).width).toBeGreaterThanOrEqual(-1)
})

test('held sideways, the card after the last record takes the width', async ({ page }) => {
  await size(page, 844, 390)
  await page.goto('/?genre=deepquay')
  await expect(part(page, 'RecordSheet')).toBeVisible()
  const card = page.locator('.slot[data-front] [data-part="WhereNext"]')
  for (let step = 0; step < 12 && !(await card.isVisible()); step += 1) {
    // A click where it stands: a tap would first scroll the sheet.
    await page.locator('[data-part="StopNav"] [data-key="next"]').evaluate((el) => el.click())
  }
  await expect(card).toBeVisible()
  await expect.poll(async () => (await card.boundingBox()).width).toBeGreaterThan(560)
  await expect(page.locator('[data-part="StopNav"] [data-key="next"]')).toBeInViewport({ ratio: 1 })
})

test('held sideways, the credit of the map of the cities stands beside the home panel', async ({ page }) => {
  await size(page, 844, 390)
  await page.goto('/')
  await press(part(page, 'MapButtons').getByRole('button', { name: 'Cities' }))
  const credit = page.getByRole('link', { name: '© OpenStreetMap contributors' })
  await expect(credit).toBeVisible()
  // The panel is painted over the map and lets a finger through: compare the places.
  const panel = await part(page, 'HomePanel').boundingBox()
  await expect.poll(async () => (await credit.boundingBox()).x).toBeGreaterThanOrEqual(panel.x + panel.width - 1)
})

test('held sideways, "See all" of a city keeps its tap area above the sleeve', async ({ page }) => {
  await size(page, 844, 390)
  await page.goto('/?city=lanternhead')
  const all = part(page, 'Stop').getByRole('button', { name: 'See all' })
  await expect(all).toBeVisible()
  await expect.poll(() => all.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const found = document.elementFromPoint(box.x + box.width / 2, box.bottom - 3)
    return !!found && el.contains(found)
  })).toBe(true)
})

test('a map that did not load is not said to be drawing', async ({ page }) => {
  // The 3D code never arrives, so nothing but the failed data can end the drawing note.
  await page.route('**/assets/*.js', (route) => (/WorldCanvas/.test(route.request().url())
    ? new Promise(() => {}) : route.continue()))
  await page.route('**/data/map.json*', (route) => route.fulfill({ status: 500, body: '' }))
  await page.goto('/', { waitUntil: 'commit' })
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The map did not load.')
  // At once: a long wait would end with the fallback to the flat map and prove nothing.
  await expect(page.getByText('Drawing the world…')).toHaveCount(0, { timeout: 1000 })
})

test('a place whose list did not load stands on paper, with its links', async ({ page }) => {
  await size(page, 390, 844)
  await page.route('**/api/shop/in-stock*', (route) => route.fulfill({ status: 503, body: '' }))
  await page.goto('/?genre=deepquay')
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Legal' })).toBeAttached()
  // The place still says what it is, family and period.
  await expect(part(page, 'Stop').locator('.stop-line')).toContainText(', ')
})

test('the search results name the shop list once', async ({ page }) => {
  await size(page, 390, 844)
  await page.goto('/')
  await press(part(page, 'BottomBar').getByRole('button', { name: 'Search' }))
  await page.locator('#search-field').fill('plume')
  await expect(part(page, 'RecordResults')).toContainText('First Light')
  await expect(page.getByRole('heading', { name: 'Records at YOYAKU' })).toHaveCount(1)
})

test('the first row of site links keeps the language on a 375 wide phone', async ({ page }) => {
  await size(page, 375, 667)
  await page.goto('/')
  const links = part(page, 'HomePanel').locator('[data-part="SiteLinks"]')
  const top = (name) => links.getByRole(name === 'Français' ? 'button' : 'link', { name }).evaluate((el) => el.getBoundingClientRect().top)
  expect(await top('Français')).toBe(await top('Legal'))
})

test.describe('in French', () => {
  test.use({ locale: 'fr-FR' })

  test('the site links stand in the same order, the language in the same place', async ({ page }) => {
    await size(page, 390, 844)
    await page.goto('/')
    await expect(part(page, 'HomePanel').locator('[data-part="SiteLinks"] > *'))
      .toHaveText(['Mentions légales', 'Confidentialité', 'Crédits', 'Code source', 'English', 'Licences'])
  })

  test('the way back and the way to all records are said in French', async ({ page }) => {
    await size(page, 390, 844)
    await page.goto('/?genre=deepquay&record=ZZT001')
    await expect(page.locator('[data-part="TopBar"] .back')).toHaveText('Carte')
    await expect(page.locator('[data-part="Stop"]').getByRole('button', { name: 'Tout voir' })).toBeVisible()
  })
})
