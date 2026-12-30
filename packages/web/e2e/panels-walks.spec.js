// "Where next?", the place without stock, walks and sharing.
import { expect, inFront, leavePlace, test } from './fixtures.js'

const part = (page, name) => page.locator(`[data-part="${name}"]`)
const sheetTitle = (page) => page.locator('[data-part="RecordSheet"] h2')

// A thumb where the screen takes touch, the mouse elsewhere.
test.beforeEach(async ({ page, hasTouch }) => {
  page.press = (locator) => (hasTouch ? locator.tap() : locator.click())
  // The share sheet and the clipboard of the device: `window.copied` is what left.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true })
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text) => { window.copied = text } }, configurable: true,
    })
  })
})

async function toTheEnd(page) {
  await expect(sheetTitle(page)).toBeVisible()
  const card = inFront(page, 'WhereNext')
  for (let i = 0; i < 9 && !(await card.isVisible()); i += 1) {
    await page.press(page.getByRole('button', { name: 'Next', exact: true }))
  }
  await expect(card).toBeVisible()
  return card
}

test('the first walk goes on from the end card to its second stop', async ({ page }) => {
  await page.goto('/')
  await page.press(page.getByRole('button', { name: /^Start with / }))
  await expect(part(page, 'WalkNote')).toContainText('Stop 1 of 5, From Meadow to Tiny Signal')

  const card = await toTheEnd(page)
  await expect(card.getByRole('heading', { level: 2 })).toHaveText('Where next?')
  const next = card.getByRole('button', { name: /Stop 2 of 5/ })
  await expect(next).toContainText('Birdtape')
  await expect(next).toContainText('5 in stock')

  await page.press(next)
  await expect(page).toHaveURL(/\?genre=birdtape&record=/)
  await expect(part(page, 'WalkNote')).toContainText('Stop 2 of 5')
  // On a computer the words about the genre wait behind their line.
  const about = page.getByRole('button', { name: 'About Birdtape' })
  if (page.viewportSize().width >= 1000) await about.click()
  await expect(part(page, 'PlaceText')).toContainText('About Birdtape')
})

test('a genre without records offers three places that have some', async ({ page }) => {
  await page.goto('/?genre=saltdisco')
  const card = part(page, 'WhereNext')
  await expect(card.getByRole('heading', { level: 2 })).toHaveText('No Salt Disco in stock today')
  const places = card.locator('.wn-row').filter({ hasText: 'in stock' })
  await expect(places).toHaveCount(3)
  // It still says what the genre is, and the way to hear it stays on the first screen.
  await expect(part(page, 'PlaceText')).toContainText('About Salt Disco')
  await expect(part(page, 'PlaceText')).toContainText('Birthplace:')
  await expect(card.getByRole('button', { name: 'Hear the selection' })).toBeInViewport()

  const name = await places.first().locator('b').textContent()
  await page.press(places.first())
  await expect(page.locator('[data-part="Stop"] h1')).toHaveText(name)
  await expect(sheetTitle(page)).toBeVisible()
})

test('"Hear the selection" asks about YouTube in the same tap', async ({ page }) => {
  await page.goto('/?genre=saltdisco')
  const card = part(page, 'WhereNext')
  await expect(card).toContainText('3 tracks to hear on YouTube')
  await page.press(card.getByRole('button', { name: 'Hear the selection' }))
  await expect(page.getByRole('dialog', { name: 'Play this video from YouTube?' })).toBeVisible()
})

test('a walk opens from the menu, starts, and shows its note and its stops', async ({ page }) => {
  await page.goto('/')
  await page.press(page.getByRole('button', { name: 'Menu' }))
  const row = part(page, 'WalkList').getByRole('button', { name: /From Meadow to Tiny Signal/ })
  await expect(row).toContainText('5 stops, 3 with records in stock')
  await page.press(row)

  const walk = part(page, 'WalkPage')
  await expect(page.getByRole('heading', { name: 'From Meadow to Tiny Signal' })).toHaveCount(1)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('From Meadow to Tiny Signal')
  await expect(walk.locator('.walk-stops li')).toHaveCount(5)
  await expect(walk.locator('.walk-stops li').first()).toContainText('listen to the drums first')

  await page.press(walk.getByRole('button', { name: 'Start this walk' }))
  await expect(page).toHaveURL(/\?genre=meadow&record=/)
  await page.press(part(page, 'WalkNote').getByRole('button', { name: 'See the whole walk' }))
  await expect(walk.locator('.walk-stops li')).toHaveCount(5)
})

test('a shared walk opens on another device', async ({ page, baseURL }) => {
  await page.goto('/?city=portamber')
  await expect(part(page, 'Stop')).toBeVisible()
  await page.goto('/?genre=rise%26drift')
  await expect(part(page, 'Stop')).toBeVisible()
  await page.press(leavePlace(page))
  await page.press(page.getByRole('button', { name: 'Menu' }))
  await page.press(page.getByRole('button', { name: /^Your walk/ }))
  await page.press(page.getByRole('button', { name: 'Share this walk' }))
  await expect(page.getByText('Link copied').first()).toBeVisible()
  const link = await page.evaluate(() => window.copied)
  expect(link.startsWith(`${baseURL}/#path=`)).toBe(true)

  // Nothing kept from this visit: the link alone makes the walk.
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await page.goto('about:blank')
  await page.goto(link)
  const walk = part(page, 'WalkPage')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('A shared walk')
  await expect(walk.locator('.walk-stops li')).toHaveText([/Port Amber/, /Rise & Drift/])
  await page.press(walk.getByRole('button', { name: 'Start this walk' }))
  await expect(part(page, 'WalkNote')).toContainText('Stop 1 of 2, A shared walk')
})

test('a place is shared by its plain page', async ({ page, baseURL }) => {
  await page.goto('/?genre=meadow')
  await expect(sheetTitle(page)).toBeVisible()
  // A phone has "Share" in the top bar, a computer beside the name of the place.
  await page.press(page.locator('[data-part="TopBar"], .stop-head').getByRole('button', { name: 'Share' }))
  await expect.poll(() => page.evaluate(() => window.copied)).toBe(`${baseURL}/genre/meadow`)
})

test('nothing is asked of Discogs, nor of an account', async ({ page }) => {
  const asked = []
  page.on('request', (request) => asked.push(new URL(request.url())))
  await page.goto('/?genre=saltdisco')
  await expect(part(page, 'WhereNext')).toBeVisible()
  await page.goto('/?city=portamber')
  await expect(part(page, 'Stop')).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(asked.filter((url) => url.hostname.endsWith('discogs.com'))).toEqual([])
  const gone = /^\/api\/(auth|artwork|collection|wantlist|taste|crate|reco|recommendations)/
  expect(asked.filter((url) => gone.test(url.pathname)).map((url) => url.pathname)).toEqual([])
})
