import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { test as base, expect } from '@playwright/test'

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
const EMPTY_BORDERS = {
  type: 'Topology',
  objects: { countries: { type: 'GeometryCollection', geometries: [] } },
  arcs: [],
}
const CORS = { 'access-control-allow-origin': '*' }

// Takes the place of YouTube's player: `window.playingVideo` is the id of the video that plays now.
const YOUTUBE_PLAYER = `
  window.playingVideo = null
  window.YT = {
    Player: class {
      constructor(element, { videoId, events }) {
        this.videoId = videoId
        this.events = events
        setTimeout(() => events.onReady({ target: this }))
      }
      playVideo() { window.playingVideo = this.videoId; this.events.onStateChange({ data: 1 }) }
      pauseVideo() { window.playingVideo = null; this.events.onStateChange({ data: 2 }) }
      stopVideo() { window.playingVideo = null }
      destroy() { window.playingVideo = null }
      getIframe() { return null }
      getDuration() { return 240 }
      getCurrentTime() { return 0 }
      seekTo() {}
    },
  }
  window.onYouTubeIframeAPIReady()
`

// Answers for everything that is not our own server, so a run gives the same
// result whatever YouTube, Discogs or a CDN does today. The globe only shows
// its cities once its textures are loaded, hence the real (1x1) picture.
async function stubOutsideWorld(context) {
  // WebKit also asks about the page's own blob: addresses, which have no host
  // name. The 3D map loads its workers from there and stays empty without them.
  await context.route(url => url.protocol !== 'blob:' && !url.hostname.endsWith('localhost'), (route) => {
    const request = route.request()
    if (request.url().includes('countries-110m.json')) {
      return route.fulfill({ json: EMPTY_BORDERS, headers: CORS })
    }
    if (request.resourceType() === 'image' || /\.(png|jpe?g|webp)(\?|$)/.test(request.url())) {
      return route.fulfill({ body: PIXEL, contentType: 'image/png', headers: CORS })
    }
    if (request.url() === 'https://www.youtube.com/iframe_api') {
      return route.fulfill({ body: YOUTUBE_PLAYER, contentType: 'text/javascript' })
    }
    return route.abort()
  })
  // Our API asks Discogs for the covers it has not cached yet.
  await context.route('**/api/artwork?*', route => route.fulfill({ json: { artwork: {} } }))
}

// Without a graphics card the browser draws the 3D scenes on the processor, and
// draws them as often as it can: a button then answers after many seconds. One
// picture a second is enough for a test. The app itself is not changed.
function drawLessOften() {
  const draw = window.requestAnimationFrame.bind(window)
  const forget = window.cancelAnimationFrame.bind(window)
  const waiting = new Map()
  let last = 0
  window.requestAnimationFrame = (callback) => {
    const id = ++last
    const timer = setTimeout(() => {
      const frame = draw((time) => { waiting.delete(id); callback(time) })
      waiting.set(id, () => forget(frame))
    }, 1000)
    waiting.set(id, () => clearTimeout(timer))
    return id
  }
  window.cancelAnimationFrame = (id) => {
    waiting.get(id)?.()
    waiting.delete(id)
  }
}

/**
 * Every test fails on an uncaught error and on a crashed part of the page,
 * including one that was replaced by the "Something went wrong" message.
 *
 * `returning` (default true): the visitor has already passed the welcome screen.
 * `youtube` (default 'yes'): the answer about YouTube kept on the device, or null.
 */
export const test = base.extend({
  returning: [true, { option: true }],
  youtube: ['yes', { option: true }],

  context: async ({ context, returning, youtube }, run) => {
    await stubOutsideWorld(context)
    await context.addInitScript(drawLessOften)
    if (returning) {
      await context.addInitScript(() => {
        if (location.hostname.endsWith('localhost')) localStorage.setItem('discoworld-onboarded', '1')
      })
    }
    if (youtube) {
      await context.addInitScript((choice) => {
        if (!location.hostname.endsWith('localhost')) return
        localStorage.setItem('world-youtube-choice', JSON.stringify({ choice, at: new Date().toISOString(), text: 1 }))
      }, youtube)
    }
    await run(context)
  },

  page: async ({ page }, run) => {
    const problems = []
    // Leaving a page cuts its downloads and workers. WebKit reports that as errors
    // of the page, but nobody sees them.
    let leaving = false
    page.on('request', (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) leaving = true
    })
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) leaving = false })
    page.on('pageerror', (error) => {
      // WebKit also reports a font that cannot be downloaded. The site does without it.
      if (leaving || error.message.includes('/fonts.googleapis.com/')) return
      problems.push(`uncaught: ${error.message}`)
    })
    page.on('console', (message) => {
      if (message.type() === 'error' && message.text().startsWith('[ErrorBoundary]')) {
        problems.push(message.text().slice(0, 300))
      }
    })
    // Playwright's WebKit sometimes never sends the first requests of a new page (2 % of the
    // loads on a busy machine; the server hears nothing of them). A second try works.
    const goto = page.goto.bind(page)
    page.goto = (url, options) => goto(url, { timeout: 20_000, ...options }).catch((error) => {
      if (error.name !== 'TimeoutError') throw error
      return goto(url, options)
    })
    await run(page)
    expect(problems, 'errors raised by the page during the test').toEqual([])
    await expect(page.getByText('Something went wrong')).toHaveCount(0)
  },
})

export { expect }

export const viewTab = (page, name) => page.getByRole('tab', { name: new RegExp(`^${name} view`) })
export const genrePanel = page => page.getByRole('complementary', { name: /^Genre details/ })
export const records = page => genrePanel(page).getByRole('button', { name: /^(Play|Now playing:) / })
// A genre has two lists of records: 'Discogs releases' and 'Classic tracks'.
export const recordList = (page, name) => genrePanel(page).getByRole('list', { name })
export const searchBox = page => page.getByRole('combobox', { name: 'Search DiscoWorld' })
export const crash = page => page.getByText('Something went wrong')
export const player = (page, record) => page.getByRole('region', {
  name: record ? `Music player: ${record.artist} — ${record.title}` : /^Music player/,
})

/** Open a page of the site and wait until the world replaced the loading screen. */
export async function openSite(page, path = '/') {
  await page.goto(path)
  await expect(searchBox(page)).toBeVisible()
}

/** A record in a list of Detroit Techno that does not play yet: its row, its names and the id of its video. */
export async function idleRecord(page, list) {
  const row = recordList(page, list).getByRole('button', { name: /^Play / }).nth(1)
  const name = await row.getAttribute('aria-label')
  const load = file => JSON.parse(readFileSync(new URL(`../public/data/${file}`, import.meta.url), 'utf-8'))
  const known = [...load('world.json').tracks.detroittechno, ...load('releases_preview.json').releases]
  const { artist, title, youtube } = known
    .find(record => name === `Play ${record.artist} — ${record.title}, ${record.year}`)
  return { row, artist, title, video: new URL(youtube).searchParams.get('v') }
}

/** The player names this record, and YouTube plays its video. */
export async function expectPlaying(page, record) {
  await expect(player(page, record)).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.playingVideo)).toBe(record.video)
}

/** One press on a button or a text: a finger on a phone, the mouse elsewhere. */
export const press = (locator, hasTouch) => hasTouch ? locator.tap() : locator.click()

/** The same at a point of the page. */
export async function pressAt(page, x, y, hasTouch) {
  if (hasTouch) await page.touchscreen.tap(x, y)
  else await page.mouse.click(x, y)
}

/**
 * Press the 3D scene at several points, given as shares of the screen, until `outcome` or a crash message is on screen.
 */
export async function pressSceneUntil(page, outcome, points, hasTouch) {
  const settled = outcome.or(crash(page)).first()
  const { width, height } = page.viewportSize()
  await expect(async () => {
    for (const [x, y] of points) {
      await pressAt(page, width * x, height * y, hasTouch)
      if (await settled.waitFor({ timeout: 2500 }).then(() => true, () => false)) return
    }
    throw new Error('nothing in the 3D scene answered')
  }).toPass({ timeout: 120_000 })
}

/**
 * What is drawn in the 3D scene, without the texts and buttons that lie on it:
 * the number of its colours, and the share of its middle that is very bright.
 */
export async function scenePicture(page) {
  // The map stays in the page, hidden, behind the other views.
  const picture = await page.locator('canvas:visible').first().screenshot({
    scale: 'css',
    style: `body * { visibility: hidden !important; transition: none !important }
      canvas { visibility: visible !important }`,
  })
  return page.evaluate(async (data) => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const { width, height } = image
    const paper = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d')
    paper.drawImage(image, 0, 0)
    const pixels = paper.getImageData(0, 0, width, height).data
    const colours = new Set()
    const side = Math.min(width, height) / 2
    let middle = 0
    let bright = 0
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4
        const [red, green, blue] = [pixels[i], pixels[i + 1], pixels[i + 2]]
        colours.add(red << 16 | green << 8 | blue)
        if (Math.abs(x - width / 2) > side / 2 || Math.abs(y - height / 2) > side / 2) continue
        middle++
        if (red + green + blue > 450) bright++
      }
    }
    return { colours: colours.size, bright: bright / middle }
  }, picture.toString('base64'))
}
