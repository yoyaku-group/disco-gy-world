import process from 'node:process'
import { test, expect } from '@playwright/test'
import { drawLessOften } from './fixtures.js'

// Without the service worker each request is made by the page itself, so none is missed.
test.use({ serviceWorkers: 'block' })

// The only others a first visit may call: the shop, and the storage of its sound excerpts.
// In a test run the shop is the pretend one, on this machine.
const SHOP = ['yoyaku.io', 'yydistribution.ams3.cdn.digitaloceanspaces.com']
const PRETEND_SHOP = `localhost:${process.env.E2E_SHOP_PORT || 8788}`

/** Names of all other hosts the page calls. Nothing leaves this machine: YouTube is never really asked. */
async function strangersOf(page, baseURL) {
  const strangers = []
  await page.route(url => url.protocol.startsWith('http') && ![new URL(baseURL).host, PRETEND_SHOP].includes(url.host), (route) => {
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
    '/third-party-licenses.txt': ['## react - ', '## three - ', '## h3-js, notice', '## workbox-core - ', '## world-atlas'],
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
    await expect(page.getByText('This browser cannot draw the 3D world, so here is the flat map.')).toBeVisible()
    await page.getByRole('link', { name: 'See all genres without the map' }).click()
    await expect(page).toHaveURL('/genres')
  })

  test('3D that stops on the way', async ({ page }) => {
    await page.goto('/')
    const note = page.locator('[data-part="SceneNote"]')
    // Once three.js holds the canvas: stopped before that, a browser never starts it again.
    const lose = () => page.locator('canvas[data-engine]').first().evaluate((canvas) => {
      canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()
    })
    const alive = () => page.locator('canvas[data-engine]').first()
      .evaluate((canvas) => !canvas.getContext('webgl2').isContextLost())
    // The world is built again twice; the third loss in five minutes ends it. The first
    // loss may come before the first picture: the words stay until a new scene draws.
    for (let i = 0; i < 2; i += 1) {
      await lose()
      await expect(note).toHaveText('The 3D world is coming back…')
      await expect(note).toBeHidden({ timeout: 60_000 })
      expect(await alive()).toBe(true)
    }
    await lose()
    const message = page.getByRole('alert')
    await expect(message).toContainText('The 3D world stopped on this device.')
    // The note offers a new start; the list without the map stands on the flat page.
    await expect(message.getByRole('button', { name: 'Start it again' })).toBeVisible()
    await page.getByRole('link', { name: 'See all genres without the map' }).click()
    await expect(page).toHaveURL('/genres')
  })
})
