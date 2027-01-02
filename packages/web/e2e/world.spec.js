import { expect, test } from './fixtures.js'

test('the archive filters one genre without changing its map date, then opens a pressing', async ({ page }) => {
  const item = { id: 8, year: 1974, title: 'In the meadow', artist: 'Example', videos: [], styles: ['Meadow'] }
  await page.route('**/api/v1/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    const json = pathname.endsWith('/timeline') ? { years: { 1974: 1 }, genres: { meadow: 1 } }
      : pathname.endsWith('/8') ? item : { items: searchParams.get('year_min') === '1970' ? [item] : [] }
    return route.fulfill({ json })
  })
  await page.goto('/?genre=meadow')
  await page.locator('.stop-line button', { hasText: 'Archive' }).click()
  await page.getByRole('button', { name: '1970s' }).click()
  await page.locator('.ed-title').click()
  await expect(page).toHaveURL(/release=8/)
  await expect(page.getByRole('link', { name: /Discogs ↗/ })).toHaveAttribute('href', 'https://www.discogs.com/release/8')
  await page.setViewportSize({ width: 390, height: 664 })
  await page.goto('/?tab=browse&genre=meadow&from=1970&to=1979')
  await expect(page.locator('.ed-title')).toContainText('In the meadow')
  await expect.poll(() => page.evaluate(() => {
    const item = document.querySelector('.edition').getBoundingClientRect()
    return item.bottom <= document.querySelector('.bar').getBoundingClientRect().top
  })).toBe(true)
  expect(await page.locator('.bar').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
})

test('Explore shows each record, and a tap on its picture plays it', async ({ page }) => {
  await page.route('**/api/v1/pictures/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="teal"/></svg>' }))
  const heard = { id: 8, year: 1974, title: 'In the meadow', artist: 'Example', label: 'Green', country: 'France', format: 'Vinyl', styles: ['Meadow'],
    videos: [{ id: 'aaaaaaaaaaa', title: 'Side A' }, { id: 'bbbbbbbbbbb', title: 'Side B' }] }
  const silent = { ...heard, id: 9, title: 'Without a video', label: 'Not On Label (Example Self-released)', videos: [] }
  await page.route('**/api/v1/releases**', (route) => route.fulfill({ json: new URL(route.request().url()).pathname.endsWith('/8') ? heard : { items: [heard, silent] } }))
  await page.route('**/api/v1/timeline**', (route) => route.fulfill({ json: { years: { 1974: 2 }, genres: { meadow: 2 } } }))
  await page.route('**/api/v1/recommendations**', (route) => route.fulfill({ json: { items: [] } }))
  await page.goto('/?tab=browse&genre=meadow')
  const rows = page.locator('.edition')
  await expect(rows).toHaveCount(2)
  await expect(rows.first().locator('.ed-picture img')).toHaveAttribute('src', '/api/v1/pictures/aaaaaaaaaaa.webp?or=bbbbbbbbbbb')
  await expect(rows.last().locator('.ed-picture i')).toBeVisible() // drawn: nothing to play
  await expect(rows.last().getByRole('button', { name: /^Play/ })).toHaveCount(0)
  await expect(rows.last()).toContainText('France · Vinyl')
  await expect(rows.last()).not.toContainText('Not On Label')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  await rows.first().getByRole('button', { name: 'Play In the meadow' }).click()
  await expect(page.locator('.youtube-frame')).toBeVisible()
  await rows.first().locator('.ed-title').click()
  await expect(rows).toHaveCount(1)
  expect((await rows.locator('.ed-picture').boundingBox()).width).toBeGreaterThan(190)
})

test('personal station reuses the previous listener and shows the video at once', async ({ page }) => {
  const origin = 'https://station.example.test/wp-json/yoyaku/v1/radio/'
  await page.route('**/api/v1/radio', route => route.fulfill({ json: { endpoint: origin } }))
  await page.addInitScript(() => localStorage.setItem('disco_gy_anon_v1', 'test-id'))
  await page.route(origin + '**', async (route) => {
    const url = new URL(route.request().url())
    const json = url.pathname.endsWith('session') ? { token: 'test', expires: Date.now() / 1000 + 500 }
      : url.pathname.endsWith('youtube') ? { youtube_id: 'abcdefghijk' }
      : { queue: [{ product_id: 1, title: 'Test record', artist: 'Example' }] }
    await route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Credentials': 'true' } })
  })
  const identity = page.waitForRequest(origin + 'session?anon_id=test-id')
  await page.goto('/?tab=radio')
  await identity
  await page.locator('.radio-actions button').first().click()
  await expect(page.locator('.youtube-frame')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('a station says when it does not answer, and when it has no more records', async ({ page }) => {
  const origin = 'https://station.example.test/wp-json/yoyaku/v1/radio/'
  await page.route('**/api/v1/radio', (route) => route.fulfill({ json: { endpoint: origin } }))
  let down = true
  await page.route(origin + '**', (route) => {
    const url = new URL(route.request().url())
    const headers = { 'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Credentials': 'true' }
    if (url.pathname.endsWith('session')) return route.fulfill({ json: { token: 'test', expires: Date.now() / 1000 + 500 }, headers })
    if (down) return route.fulfill({ status: 500, json: {}, headers })
    const [one, two] = ['Test record', 'Another record'].map((title, i) => ({ product_id: i + 1, title, artist: 'Example' }))
    const goods = [{ product_id: 3, title: 'A bag', styles: [], discogs_id: 0 }, { product_id: 4, title: 'A slipmat', styles: ['Merchandising'], discogs_id: 0 }]
    const queue = { '': [one, ...goods], '1,3,4': [one, two], '1,3,4,2': [] }[url.searchParams.get('exclude')]
    return route.fulfill({ json: { queue }, headers })
  })
  await page.goto('/?tab=radio')
  await expect(page.getByText('This station did not answer.')).toBeVisible()
  down = false
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByText('Test record')).toBeVisible()
  // The next records come under the others, which stay, each of them once.
  const rows = page.locator('.radio-item')
  down = true
  await page.getByRole('button', { name: 'Show more' }).press('Enter')
  await expect(page.getByText('This station did not answer.')).toBeVisible()
  await expect(rows).toHaveCount(1)
  down = false
  await page.getByRole('button', { name: 'Retry' }).press('Enter')
  await expect(rows).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Show more' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Nothing more on this station.')).toBeVisible()
  await expect(rows).toHaveText([/Test record/, /Another record/])
})

test('Explore keeps its years when their numbers do not come, and a search asks for the best answer first', async ({ page }) => {
  await page.route('**/api/v1/timeline?*', (route) => route.fulfill({ status: 500, json: {} }))
  await page.route('**/api/v1/releases?*', (route) => route.fulfill({ json: { items: [], next: null } }))
  const first = page.waitForRequest('**/api/v1/releases?*')
  await page.goto('/?tab=browse&from=1990&to=1999')
  const wanted = (request) => new URL(request.url()).searchParams.get('mode')
  expect(wanted(await first)).toBe('listen') // what can be heard comes first
  await expect(page.getByRole('button', { name: 'Listen', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
  await expect(page.getByText('editions in this period')).toBeVisible()
  const asked = page.waitForRequest((request) => new URL(request.url()).searchParams.get('sort') === 'best')
  await page.getByRole('searchbox').fill('blue monday')
  expect(new URL((await asked).url()).searchParams.get('q')).toMatch(/^b/)
  expect(wanted(await asked)).toBeNull() // a search looks everywhere
  await expect(page.getByRole('button', { name: 'All editions' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('editions in this period')).toHaveCount(0) // that number does not know the search
  await page.getByRole('button', { name: 'All years', exact: true }).click()
  await expect(page).not.toHaveURL(/from=/)
  await page.getByRole('searchbox').fill('')
  await page.getByRole('button', { name: 'All editions' }).click()
  await expect(page).toHaveURL(/mode=all/)
  await expect(page.getByText('editions in this period')).toBeVisible()
})

test('a search that finds nothing in a genre can look everywhere', async ({ page }) => {
  const item = { id: 8, year: 1959, title: 'Kind Of Blue', artist: 'Miles Davis', videos: [], styles: ['Modal'] }
  await page.route('**/api/v1/timeline?*', (route) => route.fulfill({ json: { years: { 1995: 1 }, genres: { meadow: 1 } } }))
  await page.route('**/api/v1/releases?*', (route) => {
    const asked = new URL(route.request().url()).searchParams
    const narrowed = ['genre', 'year_min', 'mode'].some((key) => asked.has(key))
    return route.fulfill({ json: { items: narrowed || asked.get('q') !== 'miles davis' ? [] : [item], next: null } })
  })
  await page.goto('/?tab=browse&genre=meadow&from=1990&to=1999&mode=available&q=miles%20davis')
  await expect(page.getByText('No results')).toBeVisible()
  await page.getByRole('button', { name: 'Search everywhere' }).press('Enter')
  await expect(page.locator('.ed-title')).toContainText('Kind Of Blue')
  await expect(page.getByRole('button', { name: 'All editions' })).toBeFocused()
  await expect(page).not.toHaveURL(/genre=|from=|available/)
  await page.getByRole('searchbox').fill('nobody at all')
  await expect(page.getByText('No results')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Search everywhere' })).toHaveCount(0) // it already did
})
