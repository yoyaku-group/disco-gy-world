import { test, expect } from '@playwright/test'
import drawLessOften from './draw-less-often.js'
import { openSite, scenePicture } from './fixtures.js'

// Without the service worker each request is made by the page itself, so none is missed.
test.use({ serviceWorkers: 'block' })

// The only others a first visit may call: the shop, and the storage of its sound excerpts.
const SHOP = ['yoyaku.io', 'yydistribution.ams3.cdn.digitaloceanspaces.com']

/** Names of all other hosts the page calls. Nothing leaves this machine: YouTube is never really asked. */
async function strangersOf(page, baseURL) {
  const strangers = []
  await page.route(url => url.protocol.startsWith('http') && url.host !== new URL(baseURL).host, (route) => {
    const { hostname } = new URL(route.request().url())
    if (!SHOP.includes(hostname)) strangers.push(hostname)
    return route.abort()
  })
  return strangers
}

test.beforeEach(({ page }) => page.addInitScript(drawLessOften))

test('the map calls this site and the shop, nobody else', async ({ page, baseURL }) => {
  const strangers = await strangersOf(page, baseURL)
  await page.goto('/')
  await expect(page.locator('canvas').first()).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(strangers).toEqual([])
  await expect(page.locator('link[rel=preconnect], link[rel=dns-prefetch]')).toHaveCount(0)
  // The fonts still come, from here.
  expect(await page.evaluate(async () => {
    const loaded = await Promise.all(['16px "Space Grotesk"', '16px "JetBrains Mono"'].map(f => document.fonts.load(f)))
    return loaded.map(faces => faces.length)
  })).toEqual([1, 1])
})

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test('the home page calls nobody else either', async ({ page, baseURL }) => {
    const strangers = await strangersOf(page, baseURL)
    await page.goto('/', { waitUntil: 'load' })
    await expect(page.getByRole('link', { name: 'See all genres without the map' })).toBeVisible()
    expect(strangers).toEqual([])
  })
})

test('YouTube waits for a yes', async ({ page, baseURL, request }) => {
  const strangers = await strangersOf(page, baseURL)
  // The covers of the genre panel are another matter.
  await page.route('**/api/artwork?*', route => route.fulfill({ json: { artwork: {} } }))
  await page.addInitScript(() => localStorage.setItem('discoworld-onboarded', '1'))
  const world = await (await request.get('/data/world.json')).json()
  const { slug } = world.genres.find(g => world.tracks[g.slug]?.some(t => t.youtube))

  await page.goto(`/?genre=${encodeURIComponent(slug)}`)
  const player = page.getByRole('region', { name: /^Music player/ })
  // With the keyboard: on a phone the view buttons lie on top of this one.
  await player.getByRole('button', { name: 'Play', exact: true }).press('Enter')
  const video = page.getByRole('dialog', { name: 'Play this video from YouTube?' })
  await expect(video.getByRole('link', { name: 'Privacy page' })).toHaveAttribute('href', '/privacy')
  await video.getByRole('button', { name: 'No thanks' }).click()
  await expect(video).toBeHidden()
  await page.reload()
  await expect(player).toContainText('YouTube is off here.')
  expect(strangers).toEqual([])

  await page.getByRole('link', { name: 'YouTube choice' }).click()
  const choice = page.getByRole('dialog', { name: 'Play videos from YouTube?' })
  await expect(choice).toContainText('Your choice now: refused, ')
  await choice.getByRole('button', { name: 'Allow' }).click()
  await expect.poll(() => strangers).toContain('www.youtube.com')
  await expect(player).not.toContainText('YouTube is off here.')
})

test('the YouTube choice opens from the plain pages and from the map', async ({ page }) => {
  await page.goto('/privacy')
  const link = page.getByRole('link', { name: 'YouTube choice' })
  const choice = page.getByRole('dialog', { name: 'Play videos from YouTube?' })
  await link.click()
  await expect(choice).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(choice).toBeHidden()
  await link.click()
  await expect(choice).toBeVisible()
})

test('the licences can be read', async ({ request }) => {
  const files = {
    '/third-party-licenses.txt': ['## react - ', '## three - ', '## h3-js, notice', '## workbox-core - '],
    '/fonts/OFL-SpaceGrotesk.txt': ['The Space Grotesk Project Authors'],
    '/fonts/OFL-JetBrainsMono.txt': ['The JetBrains Mono Project Authors'],
  }
  for (const [address, words] of Object.entries(files)) {
    const response = await request.get(address)
    expect(response.headers()['content-type'], address).toContain('text/plain')
    const text = await response.text()
    for (const word of [...words, 'SIL OPEN FONT LICENSE']) expect(text, address).toContain(word)
  }
})

test.describe('a phone that cannot draw the map', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('no 3D at all', async ({ page }) => {
    await page.addInitScript(() => {
      const { getContext } = HTMLCanvasElement.prototype
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
        return kind.startsWith('webgl') ? null : getContext.call(this, kind, ...rest)
      }
    })
    await page.goto('/')
    await expect(page.getByText('This browser cannot draw the 3D world.')).toBeVisible()
    await page.getByRole('link', { name: 'See all genres without the map' }).click()
    await expect(page).toHaveURL('/genres')
  })

  test('3D that stops on the way', async ({ page }) => {
    await openSite(page)
    // Once the map is drawn: stopped while three.js prepares its first picture, it cannot start again.
    const drawn = () => expect.poll(async () => (await scenePicture(page)).colours).toBeGreaterThan(1_000)
    await drawn()
    const message = page.getByRole('alert')
    const stop = () => page.locator('canvas[data-engine]').first().evaluate((canvas) => {
      window.stopped = canvas.getContext('webgl2').getExtension('WEBGL_lose_context')
      window.stopped.loseContext()
    })
    await stop()
    await expect(message).toContainText('The 3D world stopped on this device.')
    await page.evaluate(() => window.stopped.restoreContext())
    await expect(message).toBeHidden()
    await drawn()
    await stop()
    await message.getByRole('link', { name: 'See all genres without the map' }).click()
    await expect(page).toHaveURL('/genres')
  })
})
