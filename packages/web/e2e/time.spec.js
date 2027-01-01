import { test, expect } from '@playwright/test'

// "Browse through time" with a small catalogue of its own: the real one is not in git.
const years = {
  first: 1987, last: 1990, total: 6,
  families: [{ id: 'house', name: 'House', hue: 80 }, { id: 'rock', name: 'Rock & Metal', hue: 12 }],
  genres: [
    { slug: 'house', name: 'House', family: 'house', counts: [10, 300, 9, 12] },
    { slug: 'acidhouse', name: 'Acid House', family: 'house', counts: [0, 40, 1, 0] },
    { slug: 'dubhouse', name: 'Dub House', family: 'house', counts: [0, 9, 0, 0] }, // never enough
    { slug: 'all-rock', name: 'All Rock & Metal', family: 'rock', counts: [9, 80, 70, 0] },
  ],
}
const record = (id, title, tracks) => [id, 'An Artist', title, 'A Label', 'US', 3, tracks]
const files = {
  years,
  house: {
    1987: [record(1, 'First', [])],
    1988: [record(2, 'Second', [['aaaaaaaaaaa', 'Club Mix'], ['bbbbbbbbbbb', 'Dub Mix']]), record(3, 'Third', []), record(7, 'Seventh', [['ccccccccccc', 'Radio Mix']])],
    1990: [record(4, 'Fourth', [['ddddddddddd', 'Late Mix']])],
  },
  acidhouse: { 1988: [record(8, 'Acid', [['eeeeeeeeeee', 'Acid Mix']])] },
  'all-rock': { 1988: [record(5, 'Loud', [])], 1989: [record(6, 'Louder', [])] },
}

// The archive: 60 pressings of 1988, one in two with a video, in pages of 48.
const pressing = (i) => ({
  id: 1000 - i, year: 1988, artist: 'Presser', title: `Pressing ${i}`, label: 'Plant', catno: `P ${i}`, country: 'US', format: 'Vinyl',
  videos: i % 2 ? [] : [{ id: `video${String(i).padStart(6, '0')}`, title: `Side ${i}` }], shop: null,
})
function archive(url) {
  if (url.pathname.endsWith('/timeline')) return { years: { 1988: 60 }, genres: { house: 60 } }
  let all = Array.from({ length: 60 }, (_, i) => pressing(i))
  if (url.searchParams.get('mode') === 'listen') all = all.filter((r) => r.videos.length)
  if (url.searchParams.get('q')) all = all.slice(0, 3)
  const from = Number(url.searchParams.get('cursor') || 0)
  return { items: all.slice(from, from + 48), next: all.length > from + 48 ? String(from + 48) : null }
}

// A player that answers as the one of YouTube does; the test ends or breaks a video.
const YOUTUBE = `
  window.YT = { Player: class {
    constructor(slot, options) {
      this.on = options.events; this.played = []; window.fakePlayer = this
      this.frame = document.createElement('iframe'); slot.replaceWith(this.frame)
      this.id = options.videoId
      setTimeout(() => this.on.onReady({ target: this }))
    }
    getDuration() { return 200 }
    getCurrentTime() { return this.at ?? 42 }
    seekTo(at) { this.at = at }
    getIframe() { return this.frame }
    getVideoData() { return { video_id: this.id } }
    say(data) { this.on.onStateChange({ data }) }
    playVideo() { if (window.blockedPlayer) { this.say(-1); if (window.blockedPlayer === 'told') this.on.onAutoplayBlocked(); return } if (this.played.at(-1) !== this.id) this.played.push(this.id); this.say(1) }
    pauseVideo() { this.say(2) }
    loadVideoById(id) { this.id = id; if (this.refuses) setTimeout(() => this.on.onError({ data: 150 })); else this.playVideo() }
    destroy() { this.frame.remove() }
  } }
  window.onYouTubeIframeAPIReady()`

// Only intercept
// external video hosts, including requests made before the first gesture.
const videoHost = url => /youtube|google|ytimg|doubleclick/.test(url.hostname)
const heading = (page, name) => page.getByRole('heading', { name })
const playing = (page, id) => expect(page.locator('.dock-screen')).toHaveAttribute('data-video', id)
const end = (page) => page.evaluate(() => window.fakePlayer.say(0))
async function start(page, button) {
  await button.click()
  await expect(page.locator('.dock')).toHaveAttribute('data-status', 'playing')
}

test.beforeEach(async ({ page }) => {
  await page.route('**/data/time/*.json', (route) => {
    const name = new URL(route.request().url()).pathname.match(/([^/]+)\.json$/)[1]
    return files[name] ? route.fulfill({ json: files[name] }) : route.fulfill({ status: 404 })
  })
  await page.route('**/api/v1/pictures/**', (route) => (route.request().url().includes('aaaaaaaaaaa')
    ? route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"/>' })
    : route.fulfill({ status: 404 })))
  await page.route(/\/api\/v1\/(?!pictures)/, (route) => route.fulfill({ json: archive(new URL(route.request().url())) }))
  const contacted = []
  await page.route(videoHost, (route) => {
    contacted.push(route.request().url())
    return route.fulfill({ contentType: 'text/javascript', body: YOUTUBE })
  })
  await page.goto('/time.html?y=1988&g=house')
  await expect(heading(page, 'House · 1988')).toBeVisible()
  expect(contacted).toEqual([])
})

const names = (page) => page.locator('.tile-words > button').allTextContents()

test('a genre and a family with fewer than ten records are not there, and come back with their years', async ({ page }) => {
  const genres = page.getByRole('navigation', { name: 'Genres' })
  const families = page.locator('.ridge-names')
  await expect(genres.getByRole('button')).toHaveText([/^House/, /^Acid House/])
  await genres.getByRole('button', { name: /^Acid House/ }).click()
  await expect(heading(page, 'Acid House · 1988')).toBeVisible()
  await page.getByRole('button', { name: 'One year on' }).click() // nine of House: the other family is the largest
  await expect(heading(page, 'All Rock & Metal · 1989')).toBeVisible()
  await expect(families.getByRole('button')).toHaveText([/^Rock & Metal/])
  await page.getByRole('button', { name: 'One year on' }).click()
  await expect(heading(page, 'House · 1990')).toBeVisible()
  await expect(families.getByRole('button')).toHaveText([/^House/])
  await page.getByRole('button', { name: 'One year on' }).click() // 1990 is the last one
  await expect.poll(() => names(page)).toEqual(['Fourth'])
  await page.getByRole('slider', { name: 'Year' }).fill('1988')
  await expect(heading(page, 'Acid House · 1988')).toBeVisible()
  await expect(page).toHaveURL(/y=1988&g=acidhouse/)
})

test('a record shows its picture, or a drawn one, and its sheet holds every excerpt', async ({ page }) => {
  await expect(page.locator('.tile')).toHaveCount(3)
  await expect(page.locator('.tile').first().locator('img')).toHaveAttribute('src', '/api/v1/pictures/aaaaaaaaaaa.webp')
  await expect(page.locator('.tile img')).toHaveCount(1) // the third has no picture, the second no video
  await page.getByRole('button', { name: 'Third', exact: true }).first().click() // nothing to hear: its sheet
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('heading', { name: 'Third' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await page.locator('.tile').first().hover()
  await page.getByRole('button', { name: 'Second', exact: true }).click()
  await expect(sheet.getByRole('link', { name: 'See the record' })).toHaveAttribute('href', '/?tab=browse&release=2')
  await start(page, sheet.getByRole('button', { name: /Dub Mix/ }))
  await expect(sheet).toBeHidden()
  await playing(page, 'bbbbbbbbbbb')
})

test('another family of music opens on its largest genre', async ({ page }) => {
  await page.getByRole('button', { name: /^Rock & Metal/ }).click()
  await expect(heading(page, 'All Rock & Metal · 1988')).toBeVisible()
  await expect.poll(() => names(page)).toEqual(['Loud'])
})

test('every pressing comes, page after page, and none twice', async ({ page }) => {
  await page.getByRole('button', { name: 'See every pressing (60)' }).click()
  await expect(page.locator('.tile')).toHaveCount(48)
  await page.locator('.tile').last().scrollIntoViewIfNeeded()
  await expect(page.locator('.tile')).toHaveCount(60)
  expect(new Set(await names(page)).size).toBe(60)
  await expect(page).toHaveURL(/all=1/)
  await page.getByLabel('With sound only').check()
  await expect(page.locator('.tile')).toHaveCount(30)
  await page.reload()
  await expect(page.locator('.tile')).toHaveCount(30)
})

test('a name searches all the years, and a year leads back to them', async ({ page }) => {
  await page.locator('.tile').first().hover()
  await page.getByRole('button', { name: 'Second', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'An Artist' }).click()
  await expect(heading(page, 'An Artist')).toBeVisible()
  await expect(page).toHaveURL(/q=An\+Artist/)
  await expect(page.locator('.tile')).toHaveCount(3)
  await page.locator('.tile').first().hover()
  await page.locator('.tile-words > button').first().click()
  await page.getByRole('dialog').getByRole('button', { name: '1988' }).click()
  await expect(heading(page, 'House · 1988')).toBeVisible()
  await page.getByRole('searchbox').fill('presser')
  await expect(heading(page, 'presser')).toBeVisible()
})

test('one tap plays, nothing of YouTube comes before it, and nobody is asked anything', async ({ page }) => {
  const asked = []
  page.on('request', (request) => { if (videoHost(new URL(request.url()))) asked.push(request.url()) })
  await page.mouse.wheel(0, 400)
  expect(asked).toEqual([])
  await start(page, page.getByRole('button', { name: 'Play Second' }))
  await playing(page, 'aaaaaaaaaaa')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(asked.length).toBeGreaterThan(0)
  expect(await page.evaluate(() => window.localStorage.getItem('world-youtube-choice'))).toBeNull()
  const box = await page.locator('.dock-screen').boundingBox()
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(200)
  await page.locator('.tile-picture').first().click() // the same picture pauses it
  await expect(page.locator('.dock')).toHaveAttribute('data-status', 'paused')
})

test('a visitor who switched the videos off gets none, until they are on again', async ({ page }) => {
  const asked = []
  page.on('request', (request) => { if (videoHost(new URL(request.url()))) asked.push(request.url()) })
  await page.evaluate(() => window.localStorage.setItem('world-youtube-choice', JSON.stringify({ choice: 'no', at: '2025-01-01T00:00:00Z', text: 1 })))
  await page.reload()
  await page.getByRole('button', { name: 'Play Second' }).click()
  await expect(page.getByText('Videos are switched off.')).toBeVisible()
  await expect(page.locator('.dock-screen')).toHaveCount(0)
  expect(asked).toEqual([])
  await page.getByRole('button', { name: 'Switch them on' }).click()
  await playing(page, 'aaaaaaaaaaa')
  await expect(page.locator('.dock')).toHaveAttribute('data-status', 'playing')
})

test('the player says where the track is, and goes elsewhere in it', async ({ page }) => {
  await start(page, page.getByRole('button', { name: 'Play Second' }))
  const place = page.getByRole('slider', { name: 'Position in the track' })
  await expect(place).toHaveAttribute('aria-valuetext', '0:42')
  await place.fill('90')
  expect(await page.evaluate(() => window.fakePlayer.at)).toBe(90)
})

test('one record after another, over what is gone, into the next year', async ({ page }) => {
  await start(page, page.getByRole('button', { name: 'Play 1988' }))
  await playing(page, 'aaaaaaaaaaa')
  await end(page)
  await playing(page, 'ccccccccccc') // the third record has no sound
  await page.getByRole('button', { name: 'Previous' }).click()
  await playing(page, 'aaaaaaaaaaa')
  await page.evaluate(() => window.fakePlayer.on.onError({ data: 150 }))
  await playing(page, 'bbbbbbbbbbb')
  await page.evaluate(() => window.fakePlayer.on.onError({ data: 100 }))
  await playing(page, 'ccccccccccc')
  // Nothing of the second record plays here: its picture opens its sheet, where both are crossed out.
  await page.locator('.tile-picture').first().click()
  await expect(page.getByRole('dialog').locator('ol button:disabled')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await end(page)
  await playing(page, 'ddddddddddd')
  await expect(heading(page, 'House · 1990')).toBeVisible()
  await end(page) // the last record of the last year
  await expect(page.locator('.dock')).toHaveAttribute('data-status', 'paused')
  await page.getByRole('button', { name: 'Close the player' }).click()
  await expect(page.locator('iframe')).toHaveCount(0)
})

test('when nothing plays, the page says so and crosses nothing out', async ({ page }) => {
  await page.goto('/time.html?y=1988&g=house&all=1')
  await start(page, page.getByRole('button', { name: 'Play Pressing 0', exact: true }))
  await page.evaluate(() => { window.fakePlayer.refuses = true; window.fakePlayer.on.onError({ data: 150 }) })
  await expect(page.getByText('This does not play here for now.')).toBeVisible()
  await expect(page.locator('.tile').first()).not.toHaveAttribute('data-silent')
})

test('a phone that wants a tap on the video says so', async ({ page }) => {
  await page.evaluate(() => { window.blockedPlayer = true })
  await page.getByRole('button', { name: 'Play Second' }).click()
  await expect(page.getByText('Tap the video to start it.')).toBeVisible()
  await page.evaluate(() => window.fakePlayer.say(1)) // the tap inside the video
  await expect(page.locator('.dock')).toHaveAttribute('data-status', 'playing')
  await expect(page.getByText('Tap the video to start it.')).toHaveCount(0)
})

test('a phone that refuses to start by itself says so at once', async ({ page }) => {
  await page.evaluate(() => { window.blockedPlayer = 'told' })
  await page.getByRole('button', { name: 'Play Second' }).click()
  await expect(page.getByText('Tap the video to start it.')).toBeVisible({ timeout: 2000 })
  await page.evaluate(() => { window.blockedPlayer = false })
  await page.locator('.dock').getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.locator('.dock')).toHaveAttribute('data-status', 'playing')
})

test('the music goes on through the pages of the archive', async ({ page }) => {
  await page.goto('/time.html?y=1988&g=house&all=1')
  await expect(page.locator('.tile')).toHaveCount(48)
  await start(page, page.getByRole('button', { name: 'Play Pressing 46', exact: true }))
  await end(page)
  await playing(page, 'video000048')
})

test('the space bar pauses and plays', async ({ page }) => {
  await start(page, page.getByRole('button', { name: 'Play Second' }))
  await page.locator('h2').first().click()
  await page.keyboard.press('Space')
  await expect(page.locator('.dock')).toHaveAttribute('data-status', 'paused')
  await page.keyboard.press('Space')
  await expect(page.locator('.dock')).toHaveAttribute('data-status', 'playing')
})

test('in French, and nothing wider than the screen', async ({ page }) => {
  await page.getByRole('button', { name: 'Français' }).click()
  await expect(heading(page, 'House · 1988')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Écouter 1988' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
