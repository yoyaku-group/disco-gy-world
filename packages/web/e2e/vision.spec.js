import process from 'node:process'
import { expect, test } from './fixtures.js'

const mounted = process.env.E2E_REQUIRE_3D === '1' ? 'ready' : /^(ready|flat)$/

// Two invented pressings, no shop products. The same tests must pass in
// the open flat distribution and in builds with the shared renderer.
const one = {
  schema: '3discogs/v1', release_id: 7, format: 'Vinyl', title: 'Light through glass',
  artist: 'Example', catno: 'WX7', year: 1997, diameter: '12', disc_count: 1,
  images: [{ key: 'typography', role: 'label', src: '/test/label.svg', order: 0 }],
  tracklist: [{ position: 'A', title: 'Glass', duration: '5:15' }, { position: 'B', title: 'Glass', duration: '6:10' }],
  videos: [{ id: 'abcdefghijk', title: 'A live set' }, { id: 'abcdefghijk', title: 'Duplicate' }],
}
const two = {
  ...one, release_id: 8, title: 'Cut paper', catno: 'WX8',
  images: [{ key: 'kraft', role: 'sleeve_front', src: '/test/paper.svg', order: 0 }],
  videos: [],
}

async function example(page) {
  const unexpected = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (/youtube|googlevideo/.test(url.hostname) || /\/api\/shop\/|\/clip\//.test(url.pathname) || request.resourceType() === 'media')
      unexpected.push(request.url())
  })
  await page.route('**/api/v1/vision', r => r.fulfill({ json: { items: [one, two] } }))
  await page.route('**/test/*.svg', r => r.fulfill({ contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect fill="white" width="64" height="64"/></svg>' }))
  return unexpected
}

test('the mobile label fills the artwork area without sharing a column with 3D', async ({ page }) => {
  const unexpected = await example(page)
  await page.setViewportSize({ width: 393, height: 852 })
  await page.goto('/vision.html?release_id=7')
  const label = page.locator('.dv-placeholder .dv-label')
  await expect(label).toBeVisible()
  const art = await label.boundingBox()
  const stage = await page.locator('.dv-stage').boundingBox()
  const button = await page.locator('.dv-tools button').boundingBox()
  expect(art.width).toBeGreaterThan(.89 * Math.min(stage.width, stage.height))
  const centerX = art.x + art.width / 2
  expect(Math.abs(centerX - stage.x - stage.width / 2)).toBeLessThan(1)
  expect(Math.hypot(button.x - centerX, button.y - art.y - art.height / 2)).toBeGreaterThan(art.width / 2)
  await expect(page.locator('.dv-scene canvas')).toHaveCount(0)
  expect(unexpected).toEqual([])
})

test('a window sleeve in the crate becomes a full label in the grid, and inspection stays silent', async ({ page }) => {
  const unexpected = await example(page)
  await page.goto('/vision.html?release_id=7')
  await expect(page.getByRole('heading', { name: one.title })).toBeVisible()
  await expect(page.locator('.dv-tracks time')).toHaveText(['5:15', '6:10'])
  await expect(page.locator('.dv-strip .dv-sleeve .dv-label img')).toHaveCount(1)
  await expect(page.locator('.dv-strip .dv-jacket img')).toHaveCount(1)
  if (page.viewportSize().width < 720) {
    await expect(page.locator('.dv-scene canvas')).toHaveCount(0)
    await page.locator('.dv-tools button').first().click()
  }
  await expect(page.locator('.dv-stage')).toHaveAttribute('data-render', /^(ready|flat)$/)
  if (await page.locator('.dv-stage').getAttribute('data-render') === 'ready')
    await page.locator('.dv-tools button').first().click()
  await page.getByRole('button', { name: 'Grid' }).click()
  const label = page.locator('.dv-grid .dv-label')
  await expect(label).toBeVisible()
  const ratio = await label.evaluate(el => el.offsetWidth / el.parentElement.offsetWidth)
  expect(ratio).toBeCloseTo(1, 2)
  await expect(page.locator('.dv-disc,.dv-pair,.dv-credit')).toHaveCount(0)
  await page.locator('.dv-grid button').last().click()
  await expect(page).toHaveURL(/release_id=8/)
  const next = page.getByRole('button', { name: 'Next', exact: true })
  for (let i = 0; i < 5; i++) await next.click()
  await expect(page.getByRole('heading', { name: one.title })).toBeVisible()
  await page.getByRole('button', { name: /Extras/ }).click()
  await expect(page.locator('.dv-clips > button')).toHaveText(['A live set'])
  await page.getByRole('button', { name: 'A live set' }).click()
  await expect(page.locator('iframe')).toHaveCount(1)
  await page.getByRole('button', { name: 'Close video' }).click()
  await expect(page.locator('iframe,audio,video')).toHaveCount(0)
  // The one video that was asked for, and nothing else.
  expect(unexpected.sort()).toEqual([
    expect.stringContaining('https://www.youtube-nocookie.com/embed/abcdefghijk?'),
    'https://www.youtube.com/iframe_api',
  ])
})

// A deliberately shuffled list and two similarly titled mixes. No media,
// external page, thumbnail or YouTube script is ever loaded in this test.
const listen = {
  ...two,
  videos: [{ id: '00000000002', title: 'The other side' }, { id: '00000000003', title: 'Glass 1' },
    { id: '00000000001', title: 'Glass dub' }],
  tracklist: [
    { position: 'A1', title: 'Glass', suggested_video_id: '00000000003' },
    { position: 'A2', title: 'Glass dub', video_id: '00000000001' },
    { position: 'B1', title: 'The other side', video_id: '00000000002' },
    { position: 'B2', title: 'Unavailable' },
  ],
}

async function listening(page) {
  await example(page)
  await page.route('**/api/v1/releases/8/viewer', r => r.fulfill({ json: listen }))
  await page.route('**/api/v1/vision', r => r.fulfill({ json: { items: [one, listen] } }))
  const visits = []
  await page.route('https://www.youtube-nocookie.com/**', r => {
    visits.push(new URL(r.request().url()).pathname)
    return r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Player slot</title>' })
  })
  return visits
}

test('listening needs a gesture, honors suggestions and replaces the same visible player', async ({ page }) => {
  const visits = await listening(page)
  await page.goto('/vision.html?release_id=8&view=object')
  await expect(page.locator('.dv-stage')).toHaveAttribute('data-render', mounted)
  await expect(page.getByRole('button', { name: 'Put away' })).toBeVisible()
  await expect(page.locator('.dv-now,iframe,audio,video')).toHaveCount(0)
  const exact = page.locator('.dv-cut [data-face][aria-label]')
  await expect(exact).toHaveCount(2)
  expect(visits).toEqual([])
  await exact.first().click()
  const player = page.locator('iframe')
  const visible = async id => {
    await expect(player).toHaveCount(1)
    await expect(player).toHaveAttribute('src',
      new RegExp('/embed/0000000000' + id + '[?]playsinline=1&autoplay=1&enablejsapi=1&origin='))
    await expect(player).toBeInViewport({ ratio: .99 })
    const box = await player.boundingBox()
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(200)
    await expect.poll(() => visits.at(-1)).toBe('/embed/0000000000' + id)
  }
  await visible(1)
  for (const [width, height] of [[320, 568], [844, 330], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await visible(1)
  }
  await exact.last().click()
  await visible(2)
  await page.locator('.dv-suggestion').click()
  await visible(3)
  await page.getByRole('button', { name: 'Close video' }).click()
  await expect(player).toHaveCount(0)
  expect(visits).toEqual(['/embed/00000000001', '/embed/00000000002', '/embed/00000000003'])
  await page.reload()
  await expect(exact).toHaveCount(2)
  await expect(page.locator('.dv-now,iframe,audio,video')).toHaveCount(0)
})

test('a second tap while controls load keeps one frame and one request', async ({ page }) => {
  const visits = await listening(page)
  let resume
  const wait = new Promise(resolve => { resume = resolve })
  await page.route('https://www.youtube.com/iframe_api', async route => {
    await wait
    await route.abort()
  })
  await page.goto('/vision.html?release_id=8&view=object')
  const row = page.locator('.dv-cut [data-face][aria-label]').first()
  try {
    await row.click()
    const frame = page.locator('.dv-now iframe')
    await expect(frame).toBeVisible()
    await frame.evaluate(el => { el.dataset.position = '84' })
    const otherSide = page.getByRole('button', { name: 'Side B', exact: true })
    if (await otherSide.count()) {
      await otherSide.click()
      await expect(row).toHaveAttribute('aria-pressed', 'false')
    }
    await row.click()
    await expect(row).toHaveAttribute('aria-pressed', 'true')
    await expect(frame).toHaveAttribute('data-position', '84')
  } finally { resume() }
  await expect(row).toHaveAttribute('data-playback', 'native')
  expect(visits).toEqual(['/embed/00000000001'])
})

test('changing a disabled recording never leaves a loading indicator or loads a player', async ({ page }) => {
  const visits = await listening(page)
  await page.addInitScript(() => window.localStorage.setItem('world-youtube-choice',
    JSON.stringify({ choice: 'no', at: '2025-01-01T00:00:00Z', text: 1 })))
  await page.goto('/vision.html?release_id=8&view=object')
  const rows = page.locator('.dv-cut [data-face][aria-label]')
  for (const row of [rows.first(), rows.last()]) {
    await row.click()
    await expect(row).toHaveAttribute('data-playback', 'off')
  }
  const otherSide = page.getByRole('button', { name: 'Side A', exact: true })
  if (await otherSide.count()) {
    await otherSide.click()
    await expect(rows.last()).toHaveAttribute('aria-pressed', 'false')
  }
  await rows.last().click()
  await expect(rows.last()).toHaveAttribute('aria-pressed', 'true')
  await expect(rows.last()).toHaveAttribute('data-playback', 'off')
  const putAway = page.getByRole('button', { name: 'Put away' })
  await putAway.click()
  await expect(putAway).toHaveCount(0)
  await rows.last().click()
  await expect(putAway).toBeVisible()
  await expect(rows.last()).toHaveAttribute('data-playback', 'off')
  await expect(page.locator('.dv-now iframe')).toHaveCount(0)
  expect(visits).toEqual([])
})

test('the visible player stays usable when only the optional controls script fails', async ({ page }) => {
  const visits = await listening(page)
  await page.route('https://www.youtube.com/iframe_api', r => r.abort())
  await page.goto('/vision.html?release_id=8&view=object')
  const row = page.locator('.dv-cut [data-face][aria-label]').first()
  await row.click()
  await expect(row).toHaveAttribute('data-playback', 'native')
  const frame = page.locator('.dv-now iframe')
  await expect(frame).toBeVisible()
  await frame.evaluate(el => { el.dataset.position = '84' })
  await row.click()
  await expect(frame).toBeFocused()
  await expect(frame).toHaveAttribute('data-position', '84')
  expect(visits).toEqual(['/embed/00000000001'])
})

test('a slow buffer keeps the initialized frame and its position past the startup deadline', async ({ page }) => {
  await page.clock.install()
  const visits = await listening(page)
  await page.route('https://www.youtube.com/iframe_api', route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      window.YT = { Player: class {
        constructor(frame, { events }) {
          this.events = events
          window.bufferState = data => events.onStateChange({ data })
          events.onReady({ target: this })
        }
        playVideo() { window.bufferState(1) }
      } }
      window.onYouTubeIframeAPIReady()
    `,
  }))
  await page.goto('/vision.html?release_id=8&view=object')
  const row = page.locator('.dv-cut [data-face][aria-label]').first()
  await row.click()
  await expect(row).toHaveAttribute('data-playback', 'playing')
  const frame = page.locator('.dv-now iframe')
  await frame.evaluate(el => { el.dataset.position = '84' })
  await page.evaluate(() => window.bufferState(3))
  await expect(row).toHaveAttribute('data-playback', 'buffering')
  await page.clock.fastForward(20_000)
  await expect(frame).toHaveAttribute('data-position', '84')
  await page.evaluate(() => window.bufferState(1))
  await expect(row).toHaveAttribute('data-playback', 'playing')
  expect(visits).toEqual(['/embed/00000000001'])
})

test('a direct tap on the spindle requests the first exact video and leaves the suggestion alone', async ({ page }) => {
  const visits = await listening(page)
  await page.route('**/api/v1/releases/8/viewer', r => r.fulfill({ json: { ...listen, images: one.images } }))
  await page.goto('/vision.html?release_id=8&view=object')
  const stage = page.locator('.dv-stage')
  await expect(stage).toHaveAttribute('data-render', mounted)
  const disc = stage.locator('.dv-scene canvas, .dv-placeholder').first()
  await expect(page.locator('.dv-now')).toHaveCount(0)
  if (page.viewportSize().width < 720) await disc.tap()
  else await disc.click()
  await expect(page.locator('.dv-now iframe')).toHaveAttribute('title', 'Glass dub')
  await expect(page.locator('.dv-cut [aria-pressed=true]')).toHaveText(/A2.*Glass dub/)
  await expect.poll(() => visits).toEqual(['/embed/00000000001'])
})

test('a shuffled set of linked clips has no duplicate list and retry starts only the requested cut', async ({ page }) => {
  const visits = await listening(page)
  await page.goto('/vision.html?release_id=8&view=object')
  await expect(page.locator('.dv-stage')).toHaveAttribute('data-render', /^(ready|flat)$/)
  await expect(page.getByRole('button', { name: /Edition videos|Extras/ })).toHaveCount(0)
  await expect(page.locator('.dv-cut')).toHaveCount(4)
  await expect(page.locator('.dv')).not.toContainText(/Discogs|YouTube/i)
  await page.evaluate(() => { window.refusesVideos = true })
  const row = page.locator('.dv-cut button[data-face]').nth(2)
  await row.click()
  await expect(row).toHaveAttribute('data-playback', 'failed')
  await page.evaluate(() => { window.refusesVideos = false })
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(page.locator('.dv-now iframe')).toHaveAttribute('title', 'The other side')
  await expect(row).toHaveAttribute('data-playback', 'playing')
  await row.click()
  await expect(row).toHaveAttribute('data-playback', 'paused')
  const otherSide = page.getByRole('button', { name: 'Side A' })
  if (await otherSide.count()) {
    await otherSide.click()
    await expect(otherSide).toHaveAttribute('aria-pressed', 'true')
  }
  await row.click()
  await expect(row).toHaveAttribute('data-playback', 'playing')
  await expect(page.locator('.dv-cut [aria-pressed=true]')).toHaveText(/B1.*The other side/)
  await expect.poll(() => visits).toEqual(['/embed/00000000002', '/embed/00000000002'])
})

test('choosing a record in the crate starts the first exact cut, Next and Back stay silent', async ({ page }) => {
  const visits = await listening(page)
  await page.goto('/vision.html?release_id=7')
  await page.getByRole('button', { name: 'Grid' }).click()
  await page.locator('.dv-grid button').last().click()
  await expect(page.locator('.dv-now iframe')).toHaveAttribute('title', 'Glass dub')
  await expect(page.getByRole('button', { name: 'Put away' })).toBeVisible()
  await page.getByRole('button', { name: 'Close video' }).click()
  await page.getByRole('button', { name: 'Grid' }).click()
  await page.getByRole('button', { name: 'Crate', exact: true }).click()
  await expect(page.locator('.dv-now')).toHaveCount(0)
  const next = page.getByRole('button', { name: 'Next', exact: true })
  await next.click()
  await next.click()
  await expect(page.getByRole('heading', { name: 'Cut paper' })).toBeVisible()
  await expect(page.locator('.dv-now,iframe,audio,video')).toHaveCount(0)
  expect(visits).toEqual(['/embed/00000000001'])
})

test('the native host only requests the chosen edition, never a sibling pressing', async ({ page }) => {
  const unexpected = await example(page)
  const lookups = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/v1/')) lookups.push(path)
  })
  const path = '/api/v1/releases/97/viewer'
  await page.route('**' + path, r => r.fulfill({ json: { ...one, release_id: 97, format: 'File',
    images: [], tracklist: [], disc_count: undefined } }))
  await page.goto('/vision.html?release_id=97&view=object')
  await expect(page.getByText('This is a digital edition.')).toBeVisible()
  await expect(page.locator('.dv-strip,.dv-nav,.dv-head,canvas,iframe')).toHaveCount(0)
  expect(lookups).toEqual([path])
  await page.goto('/vision.html?release_id=7.1&view=object')
  await expect(page.getByText('This edition could not be loaded.')).toBeVisible()
  expect(lookups).toEqual([path])
  expect(unexpected).toEqual([])
})

async function retainFrame(page) {
  // Keep the last frame readable for the test even when the renderer is idle.
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      return original.call(this, type, type === 'webgl2' ? { ...options, preserveDrawingBuffer: true } : options)
    }
  })
}

test('all four typeset inserts paint on a double vinyl, including the first WebKit upload', async ({ page }) => {
  const unexpected = await example(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await retainFrame(page)
  // Only the generated paper can be light. A dark jacket avoids measuring
  // a bright sleeve or any of the DOM above the WebGL framebuffer.
  await page.route('**/test/paper.svg', r => r.fulfill({ contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect fill="#111" width="64" height="64"/></svg>' }))
  const sides = ['A', 'B', 'C', 'D']
  await page.route('**/api/v1/releases/8/viewer', r => r.fulfill({ json: {
    ...two, disc_count: 2, tracklist: sides.map(position => ({ position, title: 'Untitled' })),
  } }))
  await page.goto('/vision.html?release_id=8&view=object')
  const stage = page.locator('.dv-stage')
  await expect(stage).toHaveAttribute('data-render', mounted)
  if (await stage.getAttribute('data-render') === 'flat') {
    await expect(stage.locator('.dv-label,.dv-jacket')).toHaveCount(1)
    await expect(stage.locator('.dv-disc')).toHaveCount(0)
  } else {
    for (const side of sides) {
      if (side !== 'A') await page.getByRole('button', { name: 'Side ' + side }).click()
      await expect(stage.locator('.dv-position')).toHaveText('Side ' + side)
      await expect.poll(() => stage.locator('canvas').evaluate(el => {
        const gl = el.getContext('webgl2')
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
        const rgba = new Uint8Array(4 * w * h)
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
        let paper = 0
        for (let i = 0; i < rgba.length; i += 4) {
          if (rgba[i + 3] > 230 && rgba[i] > 160 && rgba[i + 1] > 160 && rgba[i + 2] > 160) paper++
        }
        return paper / (w * h)
      })).toBeGreaterThan(.005)
    }
  }
  expect(unexpected).toEqual([])
})

test('tilting a jacket leaves room for its near corner and the extracted record', async ({ page }) => {
  const unexpected = await example(page)
  await page.setViewportSize({ width: 1230, height: 742 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await retainFrame(page)
  await page.goto('/vision.html?release_id=8')
  const stage = page.locator('.dv-stage')
  await expect(stage).toHaveAttribute('data-render', /^(ready|flat)$/)
  const slide = page.locator('.dv-tools button').first()
  if (await stage.getAttribute('data-render') === 'flat') {
    await expect(stage.locator('.dv-jacket')).toBeVisible()
    await slide.click()
    await expect(stage.locator('.dv-label,.dv-jacket')).toHaveCount(1)
  } else {
    const canvas = stage.locator('canvas')
    const box = await canvas.boundingBox()
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 33, y + 19, { steps: 10 })
    await page.mouse.up()
    await expect(slide).toHaveText('Slide out')
    await slide.click()
    await expect(page.getByRole('button', { name: 'Put away' })).toBeVisible()
    // Sample the actual drawing buffer. WebKit can paint both surfaces
    // onscreen but copy a blank frame into a separate 2D context.
    await expect.poll(() => canvas.evaluate(el => {
      const gl = el.getContext('webgl2')
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
      const rgba = new Uint8Array(4 * w * h)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
      let paper = 0, vinyl = 0
      for (let y = 0; y < 100; y++) {
        for (let x = 0; x < 100; x++) {
          const i = 4 * (w * Math.floor((y + .5) * h / 100) + Math.floor((x + .5) * w / 100))
          if (rgba[i + 3] < 220) continue // Ignore the contact shadow.
          if (!y || y === 99 || !x || x === 99) return 'clipped'
          if (rgba[i] > 170) paper++
          if (rgba[i] < 80) vinyl++
        }
      }
      return paper > 400 && vinyl > 400 ? 'both inside' : { paper, vinyl }
    }), { timeout: 9000 }).toBe('both inside')
  }
  expect(unexpected).toEqual([])
})

test('a wide record fits again after rotating the inspection sheet', async ({ page }) => {
  const unexpected = await example(page)
  await page.route('**/api/v1/releases/8/viewer', r => r.fulfill({ json: two }))
  await page.setViewportSize({ width: 844, height: 337 })
  await page.goto('/vision.html?release_id=8&view=object')
  const stage = page.locator('.dv-stage')
  await expect(stage).toHaveAttribute('data-render', /^(ready|flat)$/)
  // The standalone object opens extracted. In the flat build without
  // a linked recording its first control is already the jacket action.
  const tools = stage.locator('.dv-tools')
  const jacket = tools.getByRole('button', { name: 'Put away' })
  await jacket.click()
  await tools.getByRole('button', { name: 'Slide out' }).click()
  await expect(jacket).toBeVisible()
  // The shared renderer anchors its tooltip with a positioned slot. Its canvas
  // still has the previous width until the slot resizes. Model this in flat CI.
  if (await stage.getAttribute('data-render') === 'flat') {
    await page.locator('.dv-scene').evaluate(slot => {
      slot.style.position = 'relative'
      const canvas = document.createElement('canvas')
      canvas.width = slot.clientWidth
      slot.appendChild(canvas)
    })
  }
  for (const [width, height] of [[390, 714], [568, 292], [375, 548]]) {
    await page.setViewportSize({ width, height })
    await expect.poll(() => stage.evaluate((el, width) => {
      const bounds = el.getBoundingClientRect()
      return Math.abs(bounds.width - width) < 1 &&
        [...el.querySelectorAll('.dv-scene, .dv-tools button')].every(node => {
          const box = node.getBoundingClientRect()
          return box.width > 0 && box.left >= bounds.left - 1 && box.right <= bounds.right + 1
        })
    }, width > height ? width / 2 : width), { timeout: 8000 }).toBe(true)
  }
  await expect(page.locator('iframe,audio,video')).toHaveCount(0)
  expect(unexpected).toEqual([])
})

test('a chosen side or groove stays in view on a short inspection sheet', async ({ page }) => {
  const unexpected = await example(page)
  const tracklist = ['A1', 'A2', 'B1', 'B2', 'B3', 'C1', 'C2', 'D1']
    .map(position => ({ position, title: 'Cut ' + position }))
  await page.route('**/api/v1/releases/8/viewer', r => r.fulfill({ json: { ...two, disc_count: 2, tracklist } }))
  await page.setViewportSize({ width: 390, height: 704 })
  await page.goto('/vision.html?release_id=8&view=object')
  const tracks = page.locator('.dv-tracks button')
  await expect(tracks).toHaveCount(tracklist.length)
  await expect(page.locator('.dv-stage')).toHaveAttribute('data-render', /^(ready|flat)$/)
  // The standalone build without a physical projection has no side controls.
  if (await tracks.last().isDisabled()) {
    await expect(page.locator('.dv-sides,canvas')).toHaveCount(0)
    await expect(page.locator('.dv-tracks [aria-pressed=true]')).toHaveCount(0)
  } else {
    const visible = row => expect.poll(() => row.evaluate(el => {
      const box = el.getBoundingClientRect()
      const info = el.closest('.dv-info')
      return box.top >= info.querySelector('.dv-sides').getBoundingClientRect().bottom - 1 &&
        box.bottom <= info.getBoundingClientRect().bottom + 1
    }), { timeout: 5000 }).toBe(true)
    await page.getByRole('button', { name: 'Side D' }).click()
    await visible(tracks.last())
    await expect(tracks.last()).toHaveAttribute('aria-pressed', 'false')
    await page.getByRole('button', { name: 'Side A' }).click()
    await visible(tracks.first())
    await tracks.last().click()
    await expect(tracks.last()).toHaveAttribute('aria-pressed', 'true')
    for (const [width, height] of [[1280, 900], [844, 330], [320, 520]]) {
      await page.setViewportSize({ width, height })
      await visible(tracks.last())
    }
    await page.getByRole('button', { name: 'Side A' }).click()
    await visible(tracks.first())
    await expect(page.locator('.dv-tracks [aria-pressed=true]')).toHaveCount(0)
  }
  await expect(page.locator('iframe,audio,video')).toHaveCount(0)
  expect(unexpected).toEqual([])
})

async function duringLoad(page, item, interact) {
  const id = item.release_id
  await page.route('**/api/v1/releases/' + id + '/viewer', r => r.fulfill({ json: item }))
  let resume
  const wait = new Promise(resolve => { resume = resolve })
  await page.route('**/assets/camera-controls*.js', async r => { await wait; await r.continue() })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const stage = page.locator('.dv-stage')
  try {
    await page.goto('/vision.html?release_id=' + id + '&view=object', { waitUntil: 'domcontentloaded' })
    await expect(stage).toHaveAttribute('data-render', 'pending')
    await interact(page.locator('.dv-placeholder'))
  } finally { resume() }
  await expect(stage).toHaveAttribute('data-render', /^(ready|flat)$/)
}

for (const item of [one, two]) {
  test('a first tap on the loading object is honored once for ' + item.title, async ({ page }) => {
    const unexpected = await example(page)
    const action = page.locator('.dv-tools button').first()
    await duringLoad(page, item, async art => {
      await expect(art).toBeEnabled()
      // Dragging a preview while its scene loads is not a request to spin.
      const box = await art.boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 4 })
      await page.mouse.up()
      await expect(action).toBeEnabled()
      if (page.viewportSize().width < 720) await art.tap()
      else await art.click()
      await expect(action).toBeDisabled()
    })
    const live = await page.locator('.dv-stage').getAttribute('data-render') === 'ready'
    if (live) await expect(action).toHaveText('Stop spin')
    else await expect(page.getByRole('button', { name: /spin/i })).toHaveCount(0)
    if (item === two) await expect(page.getByRole('button', { name: 'Put away' })).toBeVisible()
    if (live) {
      await action.click()
      await expect(action).toHaveText('Spin')
    }
    await expect(page.locator('.dv-tracks [aria-pressed=true],iframe,audio,video')).toHaveCount(0)
    expect(unexpected).toEqual([])
  })
}

for (const shelve of [false, true]) {
  test('a second choice before the scene is ready ' + (shelve ? 'keeps the jacket closed' : 'keeps the disc turning'), async ({ page }) => {
    const visits = await listening(page)
    await duringLoad(page, listen, async () => {
      const exact = page.locator('.dv-cut [data-face][aria-label]')
      await exact.first().click()
      await exact.last().click()
      await expect(page.locator('.dv-now iframe')).toHaveAttribute('title', 'The other side')
      if (shelve) await page.getByRole('button', { name: 'Put away' }).click()
    })
    const live = await page.locator('.dv-stage').getAttribute('data-render') === 'ready'
    const primary = page.locator('.dv-tools button').first()
    await expect(primary).toHaveText(shelve ? 'Slide out' : live ? 'Stop spin' : 'Pause')
    await expect(page.locator('.dv-cut [aria-pressed=true]')).toHaveText(/B1.*The other side/)
    await expect(page.getByRole('button', { name: 'Put away' })).toHaveCount(shelve ? 0 : 1)
    await expect.poll(() => visits.at(-1)).toBe('/embed/00000000002')
    if (!live && !shelve) {
      await primary.click()
      await expect(primary).toHaveText('Listen')
      await primary.click()
      await expect(primary).toHaveText('Pause')
      await expect(page.locator('.dv-cut [aria-pressed=true]')).toHaveText(/B1.*The other side/)
      await expect(page.locator('.dv-now iframe')).toHaveAttribute('title', 'The other side')
    }
  })
}

test('a touch can cross the transition from preview to scene without being lost', async ({ page }) => {
  const unexpected = await example(page)
  await duringLoad(page, two, async art => {
    const box = await art.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
  })
  await page.mouse.up()
  if (await page.locator('.dv-stage').getAttribute('data-render') === 'ready')
    await expect(page.locator('.dv-tools button').first()).toHaveText('Stop spin', { timeout: 7000 })
  else await expect(page.getByRole('button', { name: /spin/i })).toHaveCount(0)
  await expect(page.locator('.dv-tracks [aria-pressed=true],iframe,audio,video')).toHaveCount(0)
  expect(unexpected).toEqual([])
})

test('a later cut choice replaces a spin request made during startup', async ({ page }) => {
  const unexpected = await example(page)
  const action = page.locator('.dv-tools button').first()
  const last = page.locator('.dv-tracks button').last()
  await duringLoad(page, two, async () => {
    await action.click()
    await expect(action).toBeDisabled()
    if (await last.isEnabled()) await last.click()
  })
  if (await last.isEnabled()) {
    await expect(last).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.dv-position')).toHaveText('B')
    if (await page.locator('.dv-stage').getAttribute('data-render') === 'ready')
      await expect(action).toHaveText('Spin')
  } else {
    await expect(page.getByRole('button', { name: /spin/i })).toHaveCount(0)
  }
  await expect(page.locator('iframe,audio,video')).toHaveCount(0)
  expect(unexpected).toEqual([])
})

test('rapid native Next opens only the last requested object without starting media', async ({ page }) => {
  const unexpected = await example(page)
  await page.route('**/api/v1/releases/*/viewer', r => r.fulfill({
    json: r.request().url().endsWith('/7/viewer') ? one : two,
  }))
  for (const id of [7, 8, 7, 8]) {
    await page.goto('/vision.html?release_id=' + id + '&view=object', { waitUntil: 'domcontentloaded' })
  }
  await expect(page.locator('.dv-edition')).toContainText('#8')
  await expect(page.locator('.dv-info h1')).toHaveText(two.title)
  await expect(page.locator('.dv-strip,.dv-nav,.dv-head,iframe,audio,video')).toHaveCount(0)
  expect(unexpected).toEqual([])
})

test('a CD shows its own case and both lists with no borrowed grooves or media', async ({ page }) => {
  const unexpected = await example(page)
  const cd = {
    ...two, release_id: 9, format: 'CD', variant: 'Limited Edition', diameter: undefined,
    images: [
      { key: 'front', role: 'sleeve_front', src: '/test/case.svg', order: 0 },
      { key: 'back', role: 'sleeve_back', src: '/test/back.svg', order: 1 },
    ],
    tracklist: [{ position: '1', title: 'Light', artist: 'Guest', duration: '3:40' }, { position: '2', title: 'Shade' }],
    package: { key: 'back', differences: ['2', '3'], tracklist: [
      { position: '1', title: 'Light' }, { position: '2', title: 'Shadow' }, { position: '3', title: 'Coda' },
    ] },
  }
  await page.route('**/api/v1/vision', r => r.fulfill({ json: { items: [two, cd] } }))
  await page.goto('/vision.html?release_id=9')
  await expect(page.locator('.dv-edition')).toContainText('CD · Limited edition · #9')
  await expect(page.getByRole('button', { name: /Extras/ })).toHaveCount(0)
  await expect(page.locator('.dv-strip [aria-current=true] img')).toHaveAttribute('src', '/test/case.svg')
  await expect(page.locator('.dv-case img')).toHaveAttribute('src', '/test/case.svg')
  await page.getByRole('button', { name: 'Back cover', exact: true }).click()
  await expect(page.locator('.dv-case img')).toHaveAttribute('src', '/test/back.svg')
  await expect(page.locator('.dv-sides,.dv-stage canvas,.dv-stage .dv-disc,iframe,audio,video')).toHaveCount(0)
  await expect(page.locator('.dv-comparison [data-difference=true]')).toHaveCount(2)
  await expect(page.locator('.dv-comparison time')).toHaveText('3:40')
  await expect(page.locator('.dv-comparison small')).toContainText('Guest')
  await expect(page.locator('.dv-comparison tr').last().locator('td')).toHaveText(['—', 'Coda'])
  await page.getByRole('button', { name: 'Grid', exact: true }).click()
  await page.locator('.dv-grid').getByRole('button', { name: /Vinyl · #8/ }).click()
  await expect(page).toHaveURL(/release_id=8/)
  await expect(page.locator('.dv-edition')).toContainText('Vinyl · #8')
  await expect(page.locator('.dv-comparison,.dv-case')).toHaveCount(0)
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.locator('.dv-case img')).toHaveAttribute('src', '/test/case.svg')
  expect(unexpected).toEqual([])
})

test('ambiguous links and duplicate rows cannot choose an edition', async ({ page }) => {
  const unexpected = await example(page)
  for (const query of ['master_id=8', 'release_id=7&release_id=8', 'master=8&release_id=7']) {
    await page.goto('/vision.html?' + query)
    await expect(page.getByText('This edition could not be loaded.')).toBeVisible()
    await expect(page.locator('.dv-info,.dv-strip,canvas,iframe')).toHaveCount(0)
  }
  await page.route('**/api/v1/vision', r => r.fulfill({ json: { items: [one, { ...two, release_id: 7 }] } }))
  await page.goto('/vision.html?release_id=7')
  await expect(page.getByText('This edition could not be loaded.')).toBeVisible()
  expect(unexpected).toEqual([])
})

test('a direct pressing link works while the crate is busy', async ({ page }) => {
  const unexpected = await example(page)
  await page.route('**/api/v1/vision', r => r.fulfill({ status: 503 }))
  await page.route('**/api/v1/releases/7/viewer', r => r.fulfill({ json: one }))
  await page.goto('/vision.html?release_id=7')
  await expect(page.getByRole('heading', { name: one.title })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled()
  expect(unexpected).toEqual([])
})

test('a rejected pressing cannot be substituted with another record', async ({ page }) => {
  const unexpected = await example(page)
  const path = '/api/v1/releases/87/viewer'
  await page.route('**' + path, r => r.fulfill({ json: { ...one, release_id: 87, schema: 'unsupported' } }))
  await page.goto('/vision.html?release_id=87')
  await expect(page.getByText('This edition could not be loaded.')).toBeVisible()
  await expect(page.locator('.dv-info,.dv-strip,canvas,iframe')).toHaveCount(0)
  await expect(page).toHaveURL(/release_id=87$/)
  expect(unexpected).toEqual([])
})

test('a busy image origin can recover without loading a whole grid at once', async ({ page }) => {
  const unexpected = await example(page)
  let active = 0, peak = 0, attempts = 0
  const items = Array.from({ length: 25 }, (_, i) => ({
    ...one, release_id: i + 1, title: 'Release ' + i,
    images: [{ ...one.images[0], src: '/test/illustration-' + i + '.svg' }],
  }))
  await page.route('**/api/v1/vision', r => r.fulfill({ json: { items } }))
  await page.route(/\/test\/illustration-\d+\.svg(?:\?retry=1)?$/, async r => {
    active++
    peak = Math.max(peak, active)
    await new Promise(resolve => setTimeout(resolve, 55))
    active--
    if (new URL(r.request().url()).pathname.endsWith('-1.svg') && ++attempts === 1)
      return r.fulfill({ status: 503, headers: { 'cache-control': 'no-store' } })
    return r.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="32"/></svg>' })
  })
  // Keep the 3D engine out of this network test on every browser.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/vision.html?release_id=1')
  await page.getByRole('button', { name: 'Grid' }).click()
  await expect(page.locator('.dv-grid button')).toHaveCount(25)
  const loaded = button => button.locator('img').evaluate(img => img.naturalWidth > 0)
  await expect.poll(() => loaded(page.locator('.dv-grid button').nth(1))).toBe(true)
  await page.locator('.dv-grid button').last().scrollIntoViewIfNeeded()
  await expect.poll(() => loaded(page.locator('.dv-grid button').last())).toBe(true)
  expect(attempts).toBeGreaterThanOrEqual(2)
  // Up to three requests from the discarded strip can still be in flight.
  expect(peak).toBeLessThanOrEqual(6)
  expect(unexpected).toEqual([])
})

test('the archive opens DiscoVision in place and preserves its search on close', async ({ page }) => {
  await example(page)
  await page.route('**/api/v1/timeline*', r => r.fulfill({ json: { years: {}, genres: {} } }))
  await page.route('**/api/v1/releases?*', r => r.fulfill({ json: { items: [] } }))
  await page.goto('/?tab=browse&q=Glass')
  await page.getByRole('button', { name: 'DiscoVision 3D' }).click()
  const viewer = page.getByRole('dialog', { name: 'DiscoVision' })
  await expect(viewer.getByRole('heading', { name: one.title })).toBeVisible()
  await viewer.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(viewer).toHaveCount(0)
  await expect(page).toHaveURL(/q=Glass/)
})

test('the archive keeps its only player inside the inspector and leaves the search intact', async ({ page }) => {
  const visits = await listening(page)
  await page.route('**/api/v1/timeline*', r => r.fulfill({ json: { years: {}, genres: {} } }))
  await page.route('**/api/v1/releases?*', r => r.fulfill({ json: { items: [] } }))
  await page.goto('/?tab=browse&q=Glass')
  await page.getByRole('button', { name: 'DiscoVision 3D' }).click()
  const viewer = page.getByRole('dialog', { name: 'DiscoVision' })
  await viewer.getByRole('button', { name: 'Grid' }).click()
  await viewer.locator('.dv-grid button').last().click()
  await expect.poll(() => page.evaluate(() => window.playingVideo)).toBe('00000000001')
  await expect(page.locator('.youtube-frame')).toHaveCount(1)
  await expect(viewer.locator('.youtube-frame')).toBeInViewport({ ratio: .99 })
  const second = viewer.locator('.dv-cut [data-face][aria-label]').last()
  await page.evaluate(() => { window.refusesVideos = true })
  await second.click()
  await expect(viewer.getByRole('button', { name: 'Try again', exact: true })).toBeVisible()
  await expect(viewer.locator('.youtube-frame')).toHaveCount(0)
  await page.evaluate(() => { window.refusesVideos = false })
  await second.click()
  await expect.poll(() => page.evaluate(() => window.playingVideo)).toBe('00000000002')
  await expect(viewer.locator('.dv-cut [aria-pressed=true]')).toHaveText(/B1.*The other side/)
  await expect(page.locator('.youtube-frame')).toHaveCount(1)
  await page.setViewportSize({ width: 640, height: 320 })
  await expect(viewer.getByRole('button', { name: 'Next', exact: true })).toBeInViewport({ ratio: .99 })
  await expect(viewer.getByRole('button', { name: 'Close', exact: true })).toBeInViewport({ ratio: .99 })
  await expect(viewer.locator('.youtube-frame')).toBeInViewport({ ratio: .99 })
  await viewer.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(viewer).toHaveCount(0)
  await expect(page.locator('.youtube-frame,iframe,audio,video')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => window.playingVideo)).toBeNull()
  await expect(page).toHaveURL(/q=Glass/)
  expect(visits).toEqual([])
})

test('a jacket put away by the visitor only slides out on the next tap', async ({ page }) => {
  const visits = await listening(page)
  await page.goto('/vision.html?release_id=8&view=object')
  await expect(page.locator('.dv-stage')).toHaveAttribute('data-render', /^(ready|flat)$/)
  await page.getByRole('button', { name: 'Put away' }).click()
  await expect(page.getByRole('button', { name: 'Slide out' }).last()).toBeVisible()
  await page.waitForTimeout(800)
  await page.locator('.dv-stage canvas, .dv-stage .dv-placeholder').first().click()
  await expect(page.getByRole('button', { name: 'Put away' })).toBeVisible()
  await expect(page.locator('.dv-now,iframe,audio,video')).toHaveCount(0, { timeout: 2500 })
  expect(visits).toEqual([])
})

test('a missing viewer chunk leaves the visitor in the archive', async ({ page }) => {
  await example(page)
  await page.route('**/api/v1/timeline*', r => r.fulfill({ json: { years: {}, genres: {} } }))
  await page.route('**/api/v1/releases?*', r => r.fulfill({ json: { items: [] } }))
  await page.route('**/assets/VisionDialog-*.js', r => r.abort())
  await page.goto('/?tab=browse&q=Glass')
  await page.getByRole('button', { name: 'DiscoVision 3D' }).click()
  await expect(page.getByText('This edition could not be loaded.')).toBeVisible()
  await expect(page.getByRole('searchbox')).toHaveValue('Glass')
  await expect(page).toHaveURL(/q=Glass/)
})
