import { test, expect } from '@playwright/test'
import drawLessOften from './draw-less-often.js'

// The pages of the API and the service worker of the map: the worker is what is tested here.
test.use({ serviceWorkers: 'allow' })
test.beforeEach(({ page }) => page.addInitScript(drawLessOften))

const PAGES = {
  '/genres': 'All genres',
  '/genres?from=a-link': 'All genres',
  '/record/not-in-the-list': 'We cannot show this record at the moment',
  '/legal': 'Legal notice',
  '/privacy': 'Privacy',
  '/credits': 'Credits',
}
const FILES = {
  '/sitemap.xml': 'application/xml',
  '/robots.txt': 'text/plain',
  '/data/record_shops.json': 'application/json',
  '/third-party-licenses.txt': 'text/plain',
  '/fonts/OFL-SpaceGrotesk.txt': 'text/plain',
  '/fonts/OFL-JetBrainsMono.txt': 'text/plain',
}

/** Address and name of the first genre of the list: the map changes, this test does not. */
async function aGenre(page) {
  await page.goto('/genres', { waitUntil: 'domcontentloaded' })
  const link = page.locator('.list a').first()
  return { address: await link.getAttribute('href'), name: await link.locator('b').textContent() }
}

test('plain pages still open after a visit to the map', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  test.skip(!await page.evaluate(() => 'serviceWorker' in navigator), 'this browser has no service worker')
  await page.waitForFunction(() => navigator.serviceWorker.controller)

  const genre = await aGenre(page)
  const pages = { ...PAGES, [genre.address]: genre.name, [`${genre.address}?page=1`]: genre.name }
  for (const [address, heading] of Object.entries(pages)) {
    await page.goto(address, { waitUntil: 'domcontentloaded' })
    await expect(page.locator('h1'), address).toContainText(heading)
    await expect(page.locator('#root'), address).toHaveCount(0)
  }
  const files = { ...FILES, [`${genre.address}/preview.png`]: 'image/png' }
  for (const [address, type] of Object.entries(files)) {
    const response = await page.goto(address)
    expect(response.headers()['content-type'], address).toContain(type)
  }

  // The map itself is still served by the worker.
  const map = await page.goto('/?view=earth', { waitUntil: 'domcontentloaded' })
  expect(map.fromServiceWorker()).toBe(true)
  await expect(page.locator('#root')).toHaveCount(1)
})

test('plain pages ask nobody else for anything', async ({ page, baseURL }) => {
  const genre = await aGenre(page)
  const asked = []
  page.on('request', request => asked.push(request.url()))
  for (const address of [genre.address, ...Object.keys(PAGES)]) {
    await page.goto(address, { waitUntil: 'load' })
  }
  expect(asked.length).toBeGreaterThan(Object.keys(PAGES).length)
  expect(asked.filter(url => new URL(url).origin !== new URL(baseURL).origin)).toEqual([])
})

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test('the home page leads to the genres and to the legal pages', async ({ page }) => {
    for (const [name, address] of [['Legal', '/legal'], ['Privacy', '/privacy'], ['Credits', '/credits']]) {
      await page.goto('/')
      await page.getByRole('link', { name }).click()
      await expect(page).toHaveURL(address)
    }
    await page.goto('/')
    await page.getByRole('link', { name: 'See all genres without the map' }).click()
    await expect(page).toHaveURL('/genres')
    const genre = page.locator('.list a').first()
    const name = await genre.locator('b').textContent()
    await genre.click()
    await expect(page.locator('h1')).toHaveText(name)
  })
})
