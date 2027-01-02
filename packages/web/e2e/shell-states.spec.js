// Search, and what the visitor gets when something is missing:
// the map file, the 3D, the network, an address that leads nowhere.
import { readFileSync } from 'node:fs'
import { expect, test } from './fixtures.js'

const press = (locator) => (test.info().project.use.hasTouch ? locator.tap() : locator.click())
const heading = (page) => page.getByRole('heading', { level: 1 })
const field = (page) => page.locator('#search-field')

async function search(page, words) {
  await page.goto('/')
  await press(page.locator('[data-part="BottomBar"]').getByRole('button', { name: 'Search' }))
  await expect(field(page)).toBeFocused()
  await field(page).fill(words)
}

const noWebGL = () => {
  const { getContext } = HTMLCanvasElement.prototype
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    return kind.startsWith('webgl') ? null : getContext.call(this, kind, ...rest)
  }
}

test.describe('search', () => {
  test('"deep house" leads to Deep House, then there with sound', async ({ page }) => {
    // The example map has invented names: one of its hills takes the real one.
    const map = JSON.parse(readFileSync('../pipeline/tests/fixtures/world_map/expected/map.json', 'utf-8'))
    map.genres.find((g) => g.slug === 'deepquay').name = 'Deep House'
    await page.route('**/data/map.json*', (route) => route.fulfill({ json: map }))
    for (const words of ['deep house', 'deephouse', 'deep house vinyl']) {
      await search(page, words)
      await expect(page.locator('.search-best h2'), words).toContainText('Deep House')
    }
    await press(page.getByRole('button', { name: 'Go there and listen' }))
    await expect(heading(page)).toHaveText('Deep House')
    await expect(page.locator('[data-part="TopBar"] .back').or(page.getByRole('button', { name: 'Close', exact: true })).first()).toBeVisible()
  })

  test('records of the shop, a typo, nothing, and the cross that empties', async ({ page }) => {
    await search(page, 'plume')
    await expect(page.getByRole('heading', { name: 'Records at YOYAKU' })).toBeVisible()
    await expect(page.locator('[data-part="RecordResults"]')).toContainText('First Light')
    await field(page).fill('meadwo')
    await expect(page.getByText('Nothing is spelled “meadwo”. Closest matches:')).toBeVisible()
    await expect(page.locator('.search-best h2')).toContainText('Meadow')
    await field(page).fill('qqqq')
    await expect(page.getByText('Nothing found for “qqqq”. Try an artist, a label or a genre.')).toBeVisible()
    await press(page.getByRole('button', { name: 'Clear' }))
    await expect(field(page)).toHaveValue('')
    await expect(field(page)).toBeFocused()
    await expect(page.getByRole('heading', { name: 'Most records in stock today' })).toBeVisible()
  })

  test('words go on to all the editions, and the way back finds the search again', async ({ page }) => {
    await page.route('**/api/v1/timeline?*', (route) => route.fulfill({ json: { years: { 1959: 1 }, genres: {} } }))
    await page.route('**/api/v1/releases?*', (route) => route.fulfill({ json: { next: null,
      items: [{ id: 8, year: 1959, title: 'Kind Of Blue', artist: 'Miles Davis', videos: [], styles: [] }] } }))
    for (const words of ['qqqq', 'plume']) { // nothing at the shop, and records there
      await search(page, words)
      await press(page.getByRole('button', { name: `Look for “${words}” in all editions` }))
      await expect(page).toHaveURL(new RegExp(`tab=browse&q=${words}`))
      await expect(page.locator('.ed-title')).toContainText('Kind Of Blue')
      await page.goBack()
      await expect(field(page)).toHaveValue(words)
    }
  })

  test('an artist of the records found opens their records', async ({ page }) => {
    await search(page, 'nora')
    await press(page.getByRole('button', { name: /^Nora Plume/ }).first())
    await expect(heading(page)).toHaveText('Nora Plume')
    await page.goBack()
    await expect(field(page)).toHaveValue('nora')
  })

  test('Enter closes the keyboard of a touch screen, a computer keeps the field', async ({ page }) => {
    await search(page, 'meadow')
    await field(page).press('Enter')
    if (test.info().project.use.hasTouch) await expect(page.getByRole('region', { name: 'Results' })).toBeFocused()
    else await expect(field(page)).toBeFocused()
  })
})

test('a map that did not load says so, and Try again brings it', async ({ page }) => {
  let down = true
  await page.route('**/data/map.json*', (route) => (down ? route.fulfill({ status: 503 }) : route.continue()))
  await page.goto('/')
  await expect(heading(page)).toHaveText('The map did not load.')
  down = false
  await press(page.getByRole('button', { name: 'Try again' }))
  await expect(heading(page)).toHaveText('Tap a place. Hear it.')
  await expect(page.getByRole('button', { name: /^Start with / })).toBeVisible()
})

test('without the 3D, the flat map does everything', async ({ page }) => {
  await page.addInitScript(noWebGL)
  await page.goto('/')
  await expect(heading(page)).toHaveText('Pick a place. Hear it.')
  await expect(page.getByText('This browser cannot draw the 3D world, so here is the flat map.')).toBeVisible()
  await press(page.locator('.flat-map').getByRole('button', { name: 'Meadow' }))
  await expect(page.getByRole('heading', { name: 'Meadow', level: 3 })).toBeInViewport()
  await press(page.locator('[data-part="HomePanel"]').getByRole('button', { name: /^Birdtape/ }))
  await expect(heading(page)).toHaveText('Birdtape')
  await expect(page.locator('[data-part="RecordSheet"]')).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('link', { name: 'See all genres without the map' })).toBeVisible()
})

test('a 3D part that cannot be downloaded gives the flat map', async ({ page }) => {
  await page.route(/\/assets\/WorldCanvas.*\.js/, (route) => route.abort())
  await page.goto('/')
  await expect(heading(page)).toHaveText('Pick a place. Hear it.')
  await expect(page.getByRole('button', { name: /^Start with / })).toBeVisible()
})

test('a style of the 3D part that cannot be downloaded gives the flat map', async ({ page }) => {
  await page.route(/\/assets\/WorldCanvas.*\.css/, (route) => route.abort())
  await page.goto('/')
  await expect(heading(page)).toHaveText('Pick a place. Hear it.')
  await expect(page.getByRole('button', { name: /^Start with / })).toBeVisible()
})

test('a network lost while the 3D still loads never loads the page again into nothing', async ({ page, context }) => {
  let drop
  const lost = new Promise((resolve) => { drop = resolve })
  await page.route(/\/assets\/WorldCanvas.*\.js/, async (route) => {
    await lost
    await route.abort('internetdisconnected')
  })
  await page.goto('/')
  await expect(heading(page)).toHaveText('Tap a place. Hear it.')
  await page.evaluate(() => { window.sameLoad = true })
  await context.setOffline(true)
  drop()
  await expect(heading(page)).toHaveText('Pick a place. Hear it.')
  await expect(page.getByRole('button', { name: /^Start with / })).toBeVisible()
  expect(await page.evaluate(() => window.sameLoad)).toBe(true)
})

test('leaving while the 3D still loads goes where the visitor goes', async ({ page }) => {
  // Safari cancels what is still on its way when the visitor leaves.
  let cancel, told
  const left = new Promise((resolve) => { cancel = resolve })
  const failed = new Promise((resolve) => { told = resolve })
  await page.exposeFunction('partFailed', () => told())
  await page.addInitScript(() => window.addEventListener('vite:preloadError', () => window.partFailed()))
  await page.route(/\/assets\/WorldCanvas.*\.js/, async (route) => { await left; await route.abort() })
  await page.route('**/legal', async (route) => { cancel(); await failed; await route.continue().catch(() => {}) })
  const asked = page.waitForRequest(/WorldCanvas.*\.js/)
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await asked
  await press(page.getByRole('button', { name: 'Menu' }).filter({ visible: true }))
  await press(page.getByRole('link', { name: 'Legal' }))
  await expect(page).toHaveURL(/\/legal$/)
  await expect(heading(page)).toHaveText('Legal notice')
})

test('a part that is gone because a new version is online loads the page again', async ({ page }) => {
  let gone = true
  await page.route(/\/assets\/WorldCanvas.*\.js/, (route) => {
    const first = gone
    gone = false
    return first ? route.abort() : route.continue()
  })
  await page.route('**/index.html?now=*', (route) => route.fulfill({
    contentType: 'text/html', body: '<script type="module" src="/assets/index-newer.js"></script>',
  }))
  // The page did ask for itself again, but WebKit under test sometimes breaks that question by
  // itself, with no server in it ("internal error"). Only then does the visit start over.
  page.on('requestfailed', (request) => {
    if (!request.isNavigationRequest() || !/internal error/.test(request.failure()?.errorText)) return
    test.info().annotations.push({ type: 'browser', description: 'broke the reload by itself' })
    gone = true
    page.goto('/').catch(() => {})
  })
  await page.goto('/')
  await page.waitForFunction(() => performance.getEntriesByType('navigation')[0]?.type === 'reload')
  await expect(heading(page)).toBeVisible()
})

test('says when the visitor is offline, and stops saying it', async ({ page, context }) => {
  await page.goto('/')
  // The 3D part is here: cut off on its way, it would say that the map did not load.
  await expect(page.locator('.world-scene')).toBeVisible()
  await context.setOffline(true)
  const note = page.locator('[data-part="Note"]')
  await expect(note).toHaveText('You are offline. The map and your basket stay here.')
  await context.setOffline(false)
  await expect(note).toHaveCount(0)
})

test.describe('addresses', () => {
  test('an unknown place, city or year is ignored', async ({ page }) => {
    for (const address of ['/?genre=nothing', '/?city=atlantis&view=earth', '/?year=abc', '/?view=moon']) {
      await page.goto(address)
      await expect(heading(page), address).toHaveText(/^Tap a (place|city)\. Hear it\.$/)
      await expect(page).not.toHaveURL(/genre=|city=|year=|moon/)
    }
  })

  test('the genre, the view and the year survive a reload, and drift=1 stays', async ({ page }) => {
    await page.goto('/?view=planet&year=1985&drift=1')
    await expect(heading(page)).toHaveText('Tap a land. Hear it.')
    await page.reload()
    await expect(page).toHaveURL('/?view=planet&year=1985&drift=1')
    await page.goto('/?genre=meadow')
    await expect(heading(page)).toHaveText('Meadow')
    await page.reload()
    await expect(heading(page)).toHaveText('Meadow')
    await expect(page).toHaveURL(/\?genre=meadow&record=/)
  })

  test('a record that left the shop says so', async ({ page }) => {
    await page.goto('/?record=NOT-THERE')
    await expect(page.locator('[data-part="Note"]')).toHaveText('That record is no longer in the shop.')
    await expect(heading(page)).toHaveText('Tap a place. Hear it.')
  })
})

test.describe('a second visit', () => {
  test.use({ serviceWorkers: 'allow' })

  test('opens again, also after data that never ended', async ({ page, context }) => {
    test.skip(test.info().project.use.browserName === 'webkit', 'WebKit does not hand service workers to the tests')
    await page.goto('/')
    await expect(page.getByRole('button', { name: /^Start with / })).toBeVisible()
    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.reload()
    await expect(page.getByRole('button', { name: /^Start with / })).toBeVisible()
    await context.addCookies([{ name: 'stuck-data', value: '1', url: page.url() }])
    await page.reload()
    await expect(heading(page)).toHaveText(/Tap a place\. Hear it\.|The map did not load\./)
    await context.clearCookies({ name: 'stuck-data' })
    await page.reload()
    await expect(page.getByRole('button', { name: /^Start with / })).toBeVisible()
  })

  test('opens without the network, with the map and the basket', async ({ page, context }) => {
    test.skip(test.info().project.use.browserName === 'webkit', 'WebKit does not hand service workers to the tests')
    await page.goto('/')
    await page.evaluate(() => navigator.serviceWorker.ready)
    // The first visit came before the service worker: the second one keeps the map.
    await page.reload()
    await expect(page.getByRole('button', { name: /^Start with / })).toBeVisible()
    // The Cities view is kept once opened, with the borders of the countries.
    const cities = page.getByRole('button', { name: 'Cities', exact: true })
    const kept = () => page.evaluate(async () => !!await caches.match('/geo/countries-110m.json'))
    await cities.click()
    await expect.poll(kept).toBe(true)
    await page.goto('/')
    await expect(page.getByRole('button', { name: /^Start with / })).toBeVisible()
    await page.evaluate(() => localStorage.setItem('world-basket', JSON.stringify(
      [{ id: 1001, sku: 'ZZT001', title: 'First Light', artists: ['Nora Plume'], price: null, image: null }])))
    await context.addCookies([{ name: 'no-network', value: '1', url: page.url() }])
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByRole('button', { name: /^Start with / })).toBeVisible()
    await expect(page.locator('[data-part="Note"]')).toHaveText('You are offline. The map and your basket stay here.')
    await page.locator('[data-part="BottomBar"]').getByRole('button', { name: /^Basket/ }).click()
    await expect(page.locator('[data-part="BasketPage"]')).toContainText('First Light')
    await page.locator('[data-part="BottomBar"]').getByRole('button', { name: 'Map', exact: true }).click()
    await cities.click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tap a city. Hear it.')
    await expect(page.locator('.world-scene[data-view="earth"][data-ready]')).toBeVisible()
    await expect(page.getByText('The map did not load.')).toHaveCount(0)
  })
})
