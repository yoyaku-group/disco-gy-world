// Owner: lot 4 (views3d). One living 3D scene, everything freed when a view is left, and
// the way back when the browser takes the WebGL context away.
/* global WeakRef */
import { expect, test } from './fixtures.js'
import { SWITCH, ready } from './views3d-tools.js'

// No trace: recording dozens of scenes drawn by the processor takes longer than the test.
test.use({ trace: 'off' })
test.setTimeout(600_000)

// Every WebGL context the page opens, held weakly so that the test keeps none alive.
function spy() {
  const seen = []
  const living = () => seen.map((r) => r.deref()).filter((gl) => gl && !gl.isContextLost())
  const get = HTMLCanvasElement.prototype.getContext
  window.__most = 0
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    const gl = get.call(this, type, ...rest)
    if (gl && type.startsWith('webgl') && !seen.some((r) => r.deref() === gl)) {
      seen.push(new WeakRef(gl))
      window.__most = Math.max(window.__most, living().length)
    }
    return gl
  }
  window.__living = () => living().length
  window.__lose = () => living()[0].getExtension('WEBGL_lose_context').loseContext()
}

const living = (page, n) => expect.poll(() => page.evaluate(() => window.__living()), { timeout: 60_000 }).toBe(n)

async function show(page, view) {
  await page.getByRole('button', { name: SWITCH[view], exact: true }).click()
  await ready(page, view)
  await living(page, 1)
  await expect(page.locator('[data-part="WorldCanvas"] .world-3d canvas')).toHaveCount(1)
}

const ROUND = ['earth', 'planet', 'genres']

test.beforeEach(async ({ page }) => {
  await page.addInitScript(spy)
  await page.goto('/')
  await ready(page)
})

test('one living 3D scene in every view, never two', async ({ page }) => {
  await living(page, 1)
  for (const view of [...ROUND, ...ROUND]) await show(page, view)
  expect(await page.evaluate(() => window.__most)).toBe(1)
})

test('no growth after 30 switches of view', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'memory is counted through the Chromium debugging protocol')
  const cdp = await context.newCDPSession(page)
  const held = async () => {
    await page.waitForTimeout(1500)
    for (let i = 0; i < 4; i++) await cdp.send('HeapProfiler.collectGarbage')
    const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters')
    return { nodes, listeners: jsEventListeners, heapMB: (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576 }
  }
  // Every view built twice before counting: what is kept for good is there by then.
  for (const view of [...ROUND, ...ROUND]) await show(page, view)
  const before = await held()
  for (let i = 0; i < 30; i++) await show(page, ROUND[i % 3])
  const after = await held()
  test.info().annotations.push({ type: 'memory', description: JSON.stringify({ before, after }) })
  console.log('30 switches', JSON.stringify({ before, after }))
  expect(after.nodes - before.nodes).toBeLessThan(20)
  expect(after.listeners - before.listeners).toBeLessThan(20)
  expect(after.heapMB - before.heapMB).toBeLessThan(8)
  expect(await page.evaluate(() => window.__most)).toBe(1)
})

test('the scene comes back when the browser takes its context, twice; then the visitor decides', async ({ page }) => {
  const note = page.locator('[data-part="SceneNote"]')
  for (const view of ['earth', 'planet']) {
    await show(page, view)
    await page.evaluate(() => window.__lose())
    await expect(note).toHaveText('The 3D world is coming back…')
    await expect(note).toBeHidden({ timeout: 30_000 })
    await ready(page, view)
    await living(page, 1)
  }
  // The third loss in five minutes: no more rebuilding by itself.
  await show(page, 'genres')
  await page.evaluate(() => window.__lose())
  await expect(note).toContainText('The 3D world stopped on this device.')
  await living(page, 0)
  // The flat map and its lists take over meanwhile.
  await expect(page.getByRole('link', { name: 'See all genres without the map' })).toBeVisible()
  await note.getByRole('button', { name: 'Start it again' }).click()
  await ready(page)
  await living(page, 1)
  await expect(note).toBeHidden()
})
