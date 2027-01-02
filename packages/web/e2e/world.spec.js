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
    const queue = url.searchParams.get('exclude') ? [] : [{ product_id: 1, title: 'Test record', artist: 'Example' }]
    return route.fulfill({ json: { queue }, headers })
  })
  await page.goto('/?tab=radio')
  await expect(page.getByText('This station did not answer.')).toBeVisible()
  down = false
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByText('Test record')).toBeVisible()
  await page.getByRole('button', { name: 'Show more' }).click()
  await expect(page.getByText('Nothing more on this station.')).toBeVisible()
  await page.getByRole('button', { name: 'From the start' }).click()
  await expect(page.getByText('Test record')).toBeVisible()
})
