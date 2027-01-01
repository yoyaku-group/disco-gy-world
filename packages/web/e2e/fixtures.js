import { Buffer } from 'node:buffer'
import process from 'node:process'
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

/** The pretend yoyaku.io of playwright.config.js. Its records and switches: see fake_shop.py. */
export const SHOP = `http://localhost:${process.env.E2E_SHOP_PORT || 8788}`

// Takes the place of an excerpt: a quarter of a second of silence.
export function silence(samples = 2000) {
  const wav = Buffer.alloc(44 + samples, 128)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + samples, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20) // PCM
  wav.writeUInt16LE(1, 22) // mono
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(8000, 28)
  wav.writeUInt16LE(1, 32)
  wav.writeUInt16LE(8, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples, 40)
  return wav
}

// Takes the place of YouTube's player: `window.playingVideo` is the id of the video that plays now.
// With `window.refusesVideos` it answers as YouTube does when it does not play a video outside its own site.
const YOUTUBE_PLAYER = `
  window.playingVideo = null
  window.YT = {
    Player: class {
      constructor(element, { videoId, events }) {
        this.videoId = videoId
        this.events = events
        setTimeout(() => events.onReady({ target: this }))
      }
      playVideo() {
        if (window.refusesVideos) { this.events.onError({ data: 150 }); return }
        window.playingVideo = this.videoId; this.events.onStateChange({ data: 1 })
      }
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
  // Our own server would make these pictures from a still of the video host.
  await context.route('**/api/v1/pictures/**', (route) => route.fulfill({ body: PIXEL, contentType: 'image/png', headers: CORS }))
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
    if (new URL(request.url()).hostname === 'shop-audio.invalid') {
      return route.fulfill({ body: silence(), contentType: 'audio/wav', headers: CORS })
    }
    return route.abort()
  })
}

// Without a graphics card the browser draws the 3D scenes on the processor, and
// draws them as often as it can: a button then answers after many seconds. One
// picture a second is enough for a test, and the first one comes at once: the 3D part
// waits for it. The app itself is not changed.
export function drawLessOften() {
  const draw = window.requestAnimationFrame.bind(window)
  const forget = window.cancelAnimationFrame.bind(window)
  const waiting = new Map()
  let last = 0
  window.requestAnimationFrame = (callback) => {
    const id = ++last
    const timer = setTimeout(() => {
      const frame = draw((time) => { waiting.delete(id); callback(time) })
      waiting.set(id, () => forget(frame))
    }, id === 1 ? 0 : 1000)
    waiting.set(id, () => clearTimeout(timer))
    return id
  }
  window.cancelAnimationFrame = (id) => {
    waiting.get(id)?.()
    waiting.delete(id)
  }
}

/**
 * Playwright's WebKit sometimes never sends the first requests of a new page (2 % of the
 * loads on a busy machine; the server hears nothing of them). A second try works.
 */
export function tryTwice(page) {
  const twice = (load) => load({ timeout: 20_000 }).catch((error) => {
    if (error.name !== 'TimeoutError') throw error
    return load({})
  })
  const goto = page.goto.bind(page)
  const reload = page.reload.bind(page)
  page.goto = (url, options) => twice((limit) => goto(url, { ...limit, ...options }))
  page.reload = (options) => twice((limit) => reload({ ...limit, ...options }))
}

/**
 * Every test starts with the pretend shop back at its start, and fails on an uncaught
 * error and on a crashed part of the page ("This screen stopped working.").
 */
export const test = base.extend({
  context: async ({ context }, run) => {
    await stubOutsideWorld(context)
    await context.addInitScript(drawLessOften)
    await run(context)
  },

  // Change what the pretend shop does: `await shop({ sell_out: 1001 })`.
  shop: [async ({ request, baseURL }, run) => {
    // Every order sets a state: one that gets no answer can be given again.
    const control = async (orders) => {
      await expect(async () => {
        const response = await request.post(`${SHOP}/__control`, { data: orders, timeout: 5_000 })
        expect(response.ok()).toBe(true)
      }).toPass({ timeout: 30_000 })
    }
    await control({ reset: true })
    // The API reads the shop every two seconds: no test starts on what the last one left,
    // seen in its first record.
    const api = `${baseURL.replace('visitor.', '')}/api/shop`
    // A request that gets no answer is asked again, within the same half minute.
    const read = (path) => request.get(`${api}/${path}`, { timeout: 5_000 })
      .then((answer) => answer.json()).catch(() => null)
    await expect.poll(async () => {
      const [status, first] = await Promise.all([read('status'), read('record/ZZT001')])
      return `${status?.mode} ${status?.catalogue?.stale} ${first?.record?.state} ${first?.record?.price?.amount_minor}`
    }, { timeout: 30_000 }).toBe('on false buy 1000')
    await run(control)
  }, { auto: true }],

  page: async ({ page, baseURL }, run) => {
    const problems = []
    // Leaving a page cuts its downloads and workers. WebKit reports that as errors
    // of the page, but nobody sees them.
    let leaving = false
    page.on('request', (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) leaving = true
    })
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) leaving = false })
    // Its report of a download that was cut can come once the next page is there, as a
    // refusal of access. An address of our own site is never refused for that reason.
    const ours = `/${new URL(baseURL).host}/`
    const cut = (message) => message.endsWith('due to access control checks.') && message.startsWith(ours)
    // Not an error of the code: the browser put off its report of a size to the next frame.
    const putOff = (message) => message.startsWith('ResizeObserver loop')
    page.on('pageerror', (error) => {
      if (!leaving && !cut(error.message) && !putOff(error.message)) problems.push(`uncaught: ${error.message}`)
    })
    page.on('console', (message) => {
      if (message.type() === 'error' && message.text().startsWith('[ErrorBoundary]')) {
        problems.push(message.text().slice(0, 300))
      }
    })
    tryTwice(page)
    await run(page)
    expect(problems, 'errors raised by the page during the test').toEqual([])
    await expect(page.getByText('This screen stopped working.')).toHaveCount(0)
  },
})

/** Leaves the open place: the back button on a phone, "Close" on a computer. */
export const leavePlace = (page) => page.locator('[data-part="TopBar"] .back')
  .or(page.locator('[data-part="Stop"]').getByRole('button', { name: 'Close', exact: true }))

/** A part of the sleeve that stands in front: its neighbours are drawn too. */
export const inFront = (page, part) => page.locator(`.slot[data-front] [data-part="${part}"]`)

export { expect }
