// Owner: lot panels. Record shops near a city: the open map, and its credit.
import { expect, inFront, test } from './fixtures.js'

const part = (page, name) => page.locator(`[data-part="${name}"]`)
// The credit of the list: the Earth behind it has its own.
const credit = (page) => part(page, 'RecordShopsPage').getByRole('link', { name: '© OpenStreetMap contributors' })

const SHOPS = Array.from({ length: 30 }, (_, i) => ({
  id: i + 1,
  name: `Invented Records ${i + 1}`,
  address: `Harbour Road ${i + 1}`,
  opening_hours: 'Tu-Fr 12:00-19:00',
  website: i % 2 ? 'https://records.example' : null,
}))

test.beforeEach(async ({ page, hasTouch }) => {
  page.press = (locator) => (hasTouch ? locator.tap() : locator.click())
})

async function openShops(page) {
  await page.goto('/?city=portamber')
  await expect(page.locator('[data-part="RecordSheet"]')).toBeVisible()
  const card = inFront(page, 'WhereNext')
  for (let i = 0; i < 9 && !(await card.isVisible()); i += 1) {
    await page.press(page.getByRole('button', { name: 'Next', exact: true }))
  }
  await page.press(card.getByRole('button', { name: /Record shops near Port Amber/ }))
}

test('the list of a city keeps the credit on screen at every scroll position', async ({ page }) => {
  await page.route('**/api/shops?**', (route) => route.fulfill({ json: { shops: SHOPS, total: 72 } }))
  await openShops(page)
  const shops = part(page, 'RecordShopsPage')
  await expect(page.getByRole('heading', { name: 'Record shops near Port Amber' })).toHaveCount(1)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Record shops near Port Amber')
  await expect(shops).toContainText('72 on the open map, closest first. Check the hours before you go.')
  await expect(shops.locator('li')).toHaveCount(30)

  for (const i of [0, 9, 19, 29]) {
    await shops.locator('li').nth(i).scrollIntoViewIfNeeded()
    await expect(credit(page)).toBeInViewport({ ratio: 1 })
  }
  const site = shops.locator('li a').first()
  await expect(site).toHaveAttribute('target', '_blank')
  await expect(site).toHaveAttribute('rel', 'noopener noreferrer')

  // And out again, to the city.
  await page.press(part(page, 'TopBar').locator('.back'))
  await expect(part(page, 'Stop')).toBeVisible()
})

test('the list comes from our own route', async ({ page }) => {
  const answered = page.waitForResponse((response) => response.url().includes('/api/shops?'))
  await openShops(page)
  const response = await answered
  expect(response.ok()).toBe(true)
  const { total } = await response.json()
  const shops = part(page, 'RecordShopsPage')
  if (total) await expect(shops.locator('li').first()).toBeVisible()
  else await expect(shops).toContainText('No record shop on the open map within 15 km of Port Amber.')
  await expect(credit(page)).toBeInViewport()
})

test('a list that did not load can be asked again', async ({ page }) => {
  let broken = true
  await page.route('**/api/shops?**', (route) => (broken
    ? route.fulfill({ status: 500 })
    : route.fulfill({ json: { shops: SHOPS.slice(0, 2), total: 2 } })))
  await openShops(page)
  const shops = part(page, 'RecordShopsPage')
  await expect(shops).toContainText('This list did not load.')
  await expect(credit(page)).toBeInViewport()
  broken = false
  await page.press(shops.getByRole('button', { name: 'Try again' }))
  await expect(shops.locator('li')).toHaveCount(2)
})
