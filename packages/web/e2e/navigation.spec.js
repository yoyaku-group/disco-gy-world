// The first visit, and Back and Forward between map, place and page.
import { SHOP, expect, test } from './fixtures.js'

const sheet = (page) => page.locator('[data-part="RecordSheet"] h2')
const back = (page) => page.locator('[data-part="TopBar"] .back')
// On a computer a place has Close in its own header, where a phone has the back button.
const computer = (page) => page.viewportSize().width >= 1000
const closePlace = (page) => (computer(page) ? page.locator('[data-part="Stop"]').getByRole('button', { name: 'Close', exact: true }) : back(page))
async function expectPlaceFromMap(page) {
  if (computer(page)) await expect(closePlace(page)).toBeVisible()
  else await expect(back(page)).toHaveText('Map')
}

async function openStart(page) {
  await page.goto('/')
  await page.getByRole('button', { name: /^Start with / }).click()
  await expect(sheet(page)).toBeVisible()
  await expect(page).toHaveURL(/\?genre=meadow&record=/)
  return sheet(page).textContent()
}

test('a first visit gets the home of a visitor, from this site and the shop only', async ({ page, baseURL }) => {
  const hosts = new Set()
  page.on('request', (request) => hosts.add(new URL(request.url()).host))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tap a place. Hear it.')
  await expect(page.getByRole('button', { name: /^Start with / })).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect([...hosts].filter((host) => host !== new URL(baseURL).host && host !== new URL(SHOP).host)).toEqual([])
  await expect(page).toHaveURL('/')
})

test('Back closes the last sheet opened, and Forward brings it again', async ({ page }) => {
  const first = await openStart(page)
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(sheet(page)).not.toHaveText(first)
  const second = await sheet(page).textContent()

  // Over a place the basket is at the top on a phone, in the bar on a computer.
  const bar = computer(page) ? 'BottomBar' : 'TopBar'
  await page.locator(`[data-part="${bar}"]`).getByRole('button', { name: /^Basket/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Basket')
  await expect(back(page)).toHaveText('Meadow')

  await page.goBack()
  await expect(sheet(page)).toHaveText(second)
  await expectPlaceFromMap(page)
  await closePlace(page).click()
  // The home tells the walk once an excerpt was heard; Next came fast here, or did not.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^(Your walk|Tap a place\. Hear it\.)$/)
  await expect(page).toHaveURL('/')

  await page.goForward()
  await expect(sheet(page)).toHaveText(second)
})

test('a reload, and coming back from the shop, find the same record', async ({ page }) => {
  await openStart(page)
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page).toHaveURL(/record=/)
  const address = page.url()
  const title = await sheet(page).textContent()

  await page.reload()
  await expect(sheet(page)).toHaveText(title)
  await expect(page).toHaveURL(address)

  // What "Buy" does: leave for the shop. Coming back is the browser's Back.
  await page.goto(`${SHOP}/?world_add=1001`)
  await page.goBack()
  await expect(sheet(page)).toHaveText(title)
  await expect(page).toHaveURL(address)
  await closePlace(page).click()
  await expect(page).toHaveURL('/')
})

test('the back button of a shared link leads to the map', async ({ page }) => {
  await page.goto('/?genre=oldquay')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Quay Shuffle')
  await expect(page).toHaveURL('/?genre=quayshuffle')
  await expectPlaceFromMap(page)
  await closePlace(page).click()
  // One place, nothing heard: the home says first what this map is.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tap a place. Hear it.')
})

test('back from the shop after the last copy is sold, the focus is not on Buy of another record', async ({ page, shop }) => {
  await page.goto('/?genre=meadow')
  const buy = page.locator('[data-part="RecordDock"] button.buy')
  await expect(buy).toContainText('Buy')
  const title = await sheet(page).textContent()
  await buy.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('handoff-ids')).toBeVisible()
  const id = Number(await page.getByTestId('handoff-ids').textContent())
  await shop({ sell_out: id })
  await expect.poll(async () => (await page.request.get(`/api/shop/in-stock?genre=meadow&state=buy`).then((r) => r.text())).includes(`"id":${id},`)).toBe(false)
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Meadow')
  await expect(page.locator('[data-part="Note"]')).toHaveText('That record is no longer in the shop.')
  await expect(sheet(page)).not.toHaveText(title)
  await expect(page.locator('.stop h1')).toBeFocused()
})
