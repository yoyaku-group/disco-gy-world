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
  house: {
    1987: [record(1, 'First', [])],
    1988: [record(2, 'Second', [['aaaaaaaaaaa', 'Club Mix'], ['bbbbbbbbbbb', 'Dub Mix']]), record(3, 'Third', []), record(7, 'Seventh', [['ccccccccccc', 'Radio Mix']])],
    1990: [record(4, 'Fourth', [['ddddddddddd', 'Late Mix']])],
  },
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
    getIframe() { return this.frame }
    getVideoData() { return { video_id: this.id } }
    say(data) { this.on.onStateChange({ data }) }
    playVideo() { if (window.blockedPlayer) { this.say(-1); if (window.blockedPlayer === 'told') this.on.onAutoplayBlocked(); return } if (this.played.at(-1) !== this.id) this.played.push(this.id); this.say(1) }
    pauseVideo() { this.say(2) }
    loadVideoById(id) { this.id = id; if (this.refuses) setTimeout(() => this.on.onError({ data: 150 })); else this.playVideo() }
    destroy() { this.frame.remove() }
  } }
  window.onYouTubeIframeAPIReady()`

// A local /assets/youtube-*.js module owns the consent UI. Only intercept
// external video hosts, including requests made before the first gesture.
const videoHost = url => /youtube|google|ytimg|doubleclick/.test(url.hostname)
const heading = (page, name) => page.getByRole('heading', { name })
const playing = (page, id) => expect(page.locator('.dock-screen')).toHaveAttribute('data-video', id)
const end = (page) => page.evaluate(() => window.fakePlayer.say(0))
async function allow(page, button) {
  await button.click()
  await page.getByRole('button', { name: 'Allow and play' }).click()
  await expect(page.locator('.dock')).toHaveAttribute('data-status', 'playing')
}

test.beforeEach(async ({ page }) => {
  await page.route('**/data/time/*.json', (route) => {
    const name = new URL(route.request().url()).pathname.match(/([^/]+)\.json$/)[1]
    return files[name] ? route.fulfill({ json: files[name] }) : route.fulfill({ status: 404 })
  })
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: archive(new URL(route.request().url())) }))
  const contacted = []
  await page.route(videoHost, (route) => {
    contacted.push(route.request().url())
    return route.fulfill({ contentType: 'text/javascript', body: YOUTUBE })
  })
  await page.goto('/time.html?y=1988&g=house')
  await expect(heading(page, 'House · 1988')).toBeVisible()
  expect(contacted).toEqual([])
})

test('the years move, and a year without records says so', async ({ page }) => {
  await expect(page.getByRole('link', { name: 'Second' })).toBeVisible()
  await page.getByRole('button', { name: 'One year on' }).click()
  await expect(heading(page, 'House · 1989')).toBeVisible()
  await expect(page.getByText('Nothing here in 1989.')).toBeVisible()
  await page.getByRole('button', { name: 'One year on' }).click()
  await page.getByRole('button', { name: 'One year on' }).click() // 1990 is the last one
  await expect(page.getByRole('link', { name: 'Fourth' })).toBeVisible()
  await expect(page).toHaveURL(/y=1990&g=house/)
})

test('another family of music opens on its largest genre', async ({ page }) => {
  await page.getByRole('button', { name: /^Rock & Metal/ }).click()
  await expect(heading(page, 'All Rock & Metal · 1988')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Loud' })).toBeVisible()
})

test('every pressing comes, page after page, and none twice', async ({ page }) => {
  await page.getByRole('button', { name: 'See every pressing (60)' }).click()
  await expect(page.locator('.card')).toHaveCount(48)
  await page.locator('.card').last().scrollIntoViewIfNeeded()
  await expect(page.locator('.card')).toHaveCount(60)
  expect(new Set(await page.locator('.card-words > a').allTextContents()).size).toBe(60)
  await expect(page).toHaveURL(/all=1/)
  await page.getByLabel('With sound only').check()
  await expect(page.locator('.card')).toHaveCount(30)
  await page.reload()
  await expect(page.locator('.card')).toHaveCount(30)
})

test('a name searches all the years, and a year leads back to them', async ({ page }) => {
  await page.getByRole('button', { name: 'An Artist' }).first().click()
  await expect(heading(page, 'An Artist')).toBeVisible()
  await expect(page).toHaveURL(/q=An\+Artist/)
  await expect(page.locator('.card')).toHaveCount(3)
  await page.locator('.card-year').first().click()
  await expect(heading(page, 'House · 1988')).toBeVisible()
  await page.getByRole('searchbox').fill('presser')
  await expect(heading(page, 'presser')).toBeVisible()
})

test('nothing of YouTube before a yes, nothing at all after a no', async ({ page }) => {
  const asked = []
  page.on('request', (request) => { if (videoHost(new URL(request.url()))) asked.push(request.url()) })
  await page.getByRole('button', { name: /Club Mix/ }).click()
  const question = page.getByRole('dialog', { name: 'Play this video from YouTube?' })
  await expect(question).toBeVisible()
  expect(asked).toEqual([])
  await question.getByRole('button', { name: 'No thanks' }).click()
  await expect(page.locator('.dock')).toHaveCount(0)
  expect(asked).toEqual([])
  await allow(page, page.getByRole('button', { name: /Club Mix/ }))
  await playing(page, 'aaaaaaaaaaa')
})

test('one record after another, over what is gone, into the next year', async ({ page }) => {
  await allow(page, page.getByRole('button', { name: 'Play 1988' }))
  await playing(page, 'aaaaaaaaaaa')
  await end(page)
  await playing(page, 'ccccccccccc') // the third record has no sound
  await page.getByRole('button', { name: 'Previous' }).click()
  await playing(page, 'aaaaaaaaaaa')
  await page.evaluate(() => window.fakePlayer.on.onError({ data: 150 }))
  await playing(page, 'bbbbbbbbbbb')
  // Refused here: it opens on YouTube. Gone for good: crossed out.
  await expect(page.getByRole('link', { name: /Club Mix/ })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=aaaaaaaaaaa')
  await page.evaluate(() => window.fakePlayer.on.onError({ data: 100 }))
  await playing(page, 'ccccccccccc')
  await expect(page.getByRole('button', { name: /Dub Mix/ })).toBeDisabled()
  await end(page)
  await playing(page, 'ddddddddddd')
  await expect(heading(page, 'House · 1990')).toBeVisible()
  await end(page) // the last record of the last year
  await expect(page.locator('.dock')).toHaveAttribute('data-status', 'paused')
  await page.getByRole('button', { name: 'Close the player' }).click()
  await expect(page.locator('iframe')).toHaveCount(0)
})

test('when YouTube refuses everything, the page says so and crosses nothing out', async ({ page }) => {
  await page.goto('/time.html?y=1988&g=house&all=1')
  await allow(page, page.getByRole('button', { name: /Side 0$/ }))
  await page.evaluate(() => { window.fakePlayer.refuses = true; window.fakePlayer.on.onError({ data: 150 }) })
  await expect(page.getByText('YouTube refuses to play here for now.')).toBeVisible()
  await expect(page.locator('.card ol button:disabled')).toHaveCount(0)
  await expect(page.locator('.dock').getByRole('link', { name: 'Open on YouTube' })).toBeVisible()
})

test('a phone that wants a tap on the video says so', async ({ page }) => {
  await page.evaluate(() => { window.blockedPlayer = true })
  await page.getByRole('button', { name: /Club Mix/ }).click()
  await page.getByRole('button', { name: 'Allow and play' }).click()
  await expect(page.getByText('Tap the video to start it.')).toBeVisible()
  await page.evaluate(() => window.fakePlayer.say(1)) // the tap inside the video
  await expect(page.locator('.dock')).toHaveAttribute('data-status', 'playing')
  await expect(page.getByText('Tap the video to start it.')).toHaveCount(0)
})

test('a phone that refuses to start by itself says so at once', async ({ page }) => {
  await page.evaluate(() => { window.blockedPlayer = 'told' })
  await page.getByRole('button', { name: /Club Mix/ }).click()
  await page.getByRole('button', { name: 'Allow and play' }).click()
  await expect(page.getByText('Tap the video to start it.')).toBeVisible({ timeout: 2000 })
  await page.evaluate(() => { window.blockedPlayer = false })
  await page.locator('.dock').getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.locator('.dock')).toHaveAttribute('data-status', 'playing')
})

test('the music goes on through the pages of the archive', async ({ page }) => {
  await page.goto('/time.html?y=1988&g=house&all=1')
  await expect(page.locator('.card')).toHaveCount(48)
  await allow(page, page.getByRole('button', { name: /Side 46/ }))
  await end(page)
  await playing(page, 'video000048')
})

test('the space bar pauses and plays', async ({ page }) => {
  await allow(page, page.getByRole('button', { name: /Club Mix/ }))
  await page.locator('h2').click()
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
