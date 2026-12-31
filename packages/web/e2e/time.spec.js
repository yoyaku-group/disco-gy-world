import { test, expect } from '@playwright/test'

// "Browse through time" with a small catalogue of its own: the real one is not in git.
const years = {
  first: 1987, last: 1990, total: 6,
  families: [{ id: 'house', name: 'House', hue: 80 }, { id: 'rock', name: 'Rock & Metal', hue: 12 }],
  genres: [
    { slug: 'house', name: 'House', family: 'house', counts: [1, 2, 0, 1] },
    { slug: 'all-rock', name: 'All Rock & Metal', family: 'rock', counts: [0, 1, 1, 0] },
  ],
}
const record = (id, title, tracks) => [id, 'An Artist', title, 'A Label', 'US', 3, tracks]
const files = {
  years,
  house: { 1987: [record(1, 'First', [])], 1988: [record(2, 'Second', [['aaaaaaaaaaa', 'Club Mix']]), record(3, 'Third', [])], 1990: [record(4, 'Fourth', [])] },
  'all-rock': { 1988: [record(5, 'Loud', [])], 1989: [record(6, 'Louder', [])] },
}

// A local /assets/youtube-*.js module owns the consent UI. Only intercept
// external video hosts, including requests made before the first gesture.
const videoHost = url => /youtube|google|ytimg|doubleclick/.test(url.hostname)

test.beforeEach(async ({ page }) => {
  await page.route('**/data/time/*.json', (route) => {
    const name = new URL(route.request().url()).pathname.match(/([^/]+)\.json$/)[1]
    return files[name] ? route.fulfill({ json: files[name] }) : route.fulfill({ status: 404 })
  })
  const contacted = []
  await page.route(videoHost, (route) => {
    contacted.push(route.request().url())
    return route.fulfill({ contentType: 'text/html', body: '' })
  })
  await page.goto('/time.html?y=1988&g=house')
  await expect(page.getByRole('heading', { name: /^House in 1988/ })).toBeVisible()
  expect(contacted).toEqual([])
})

test('the years move, and a year without records says so', async ({ page }) => {
  await expect(page.getByText('Second')).toBeVisible()
  await page.getByRole('button', { name: 'One year on' }).click()
  await expect(page.getByRole('heading', { name: /^House in 1989/ })).toBeVisible()
  await expect(page.getByText('Nothing here in 1989.')).toBeVisible()
  await page.getByRole('button', { name: 'One year on' }).click()
  await page.getByRole('button', { name: 'One year on' }).click() // 1990 is the last one
  await expect(page.getByText('Fourth')).toBeVisible()
  await expect(page).toHaveURL(/y=1990&g=house/)
})

test('another family of music opens on its largest genre', async ({ page }) => {
  await page.getByRole('button', { name: 'Rock & Metal', exact: true }).click()
  await expect(page.getByRole('heading', { name: /^All Rock & Metal in 1988/ })).toBeVisible()
  await expect(page.getByText('Loud')).toBeVisible()
})

test('nothing of YouTube before a yes', async ({ page }) => {
  const asked = []
  page.on('request', (request) => { if (videoHost(new URL(request.url()))) asked.push(request.url()) })
  await page.getByRole('button', { name: /Club Mix/ }).click()
  const question = page.getByRole('dialog', { name: 'Play this video from YouTube?' })
  await expect(question).toBeVisible()
  expect(asked).toEqual([])
  await question.getByRole('button', { name: 'No thanks' }).click()
  await expect(page.locator('iframe')).toHaveCount(0)
  expect(asked).toEqual([])
  await page.getByRole('button', { name: /Club Mix/ }).click()
  await page.getByRole('button', { name: 'Allow and play' }).click()
  await expect(page.locator('iframe')).toHaveAttribute('src', /^https:\/\/www\.youtube-nocookie\.com\/embed\/aaaaaaaaaaa\?/)
})
