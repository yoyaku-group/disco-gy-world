import { Buffer } from 'node:buffer'
import { expect, inFront, leavePlace, test } from './fixtures.js'

// Thirty seconds of silence, so that there is time to see an excerpt advance.
function excerpt() {
  const samples = 240_000
  const wav = Buffer.alloc(44 + samples, 128)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + samples, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(8000, 28)
  wav.writeUInt16LE(1, 32)
  wav.writeUInt16LE(8, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples, 40)
  return wav
}

test.beforeEach(async ({ page }) => {
  await page.route('https://shop-audio.invalid/**', (route) => route.fulfill({
    body: excerpt(), contentType: 'audio/wav', headers: { 'access-control-allow-origin': '*' },
  }))
  // Keeps every element that was ever asked to play, to see that it is silent later.
  await page.addInitScript(() => {
    window.__played = []
    const play = window.HTMLMediaElement.prototype.play
    window.HTMLMediaElement.prototype.play = function () {
      window.__played.push({ element: this, src: this.src })
      return play.call(this)
    }
  })
})

const asked = (page) => page.evaluate(() => window.__played.map((p) => p.src).filter((src) => src.startsWith('http')))
const audible = (page) => page.evaluate(() => window.__played.some((p) => !p.element.paused))
const playButton = (page) => page.locator('[data-part="PlayButton"]')
const line = (page) => page.locator('[data-part="TrackLine"]')
const strip = (page) => page.locator('[data-part="PlayerStrip"]')

function watchGoogle(page) {
  const seen = []
  page.context().on('request', (request) => {
    if (/(youtube|google|ytimg|googlevideo|doubleclick)/.test(new URL(request.url()).hostname)) seen.push(request.url())
  })
  return seen
}

async function start(page, press) {
  await page.goto('/')
  await press(page.getByRole('button', { name: /^Start with/ }))
  await expect(playButton(page)).toHaveAccessibleName('Pause')
}

/** The row with the selection of a genre on its first track, as a reload brings it back. */
async function selection(page, slug) {
  await page.goto(`/?genre=${slug}`)
  await expect(line(page)).toBeVisible()
  await page.evaluate(async (genre) => {
    const details = await (await fetch('/data/genres.json')).json()
    const state = window.history.state
    state.stop = { ...state.stop, tracks: details.genres[genre].records, sel: true }
    state.index = state.stop.skus.length
    state.sku = null
    window.history.replaceState(state, '')
  }, slug)
  await page.reload()
  await expect(page.locator('[data-part="SelectionSheet"]')).toBeVisible()
}

test.describe('the player', () => {
  // A finger where there is a screen for it.
  const pressing = (hasTouch) => (locator) => (hasTouch ? locator.tap() : locator.click())

  test('a tap on Start plays an excerpt of the shop, never a video', async ({ page, hasTouch }) => {
    const press = pressing(hasTouch)
    const google = watchGoogle(page)
    await start(page, press)
    await expect(line(page)).toContainText('A1 Opening')
    await expect(line(page)).toContainText(/0:0[1-9]/)
    expect((await asked(page))[0]).toContain('shop-audio.invalid')
    await press(playButton(page))
    await expect(playButton(page)).toHaveAccessibleName('Play')
    expect(await audible(page)).toBe(false)
    await press(playButton(page))
    await expect(playButton(page)).toHaveAccessibleName('Pause')
    expect(google).toEqual([])
  })

  test('a link and a reload stay silent', async ({ page }) => {
    await page.goto('/?genre=meadow')
    await expect(line(page)).toContainText('A1 Opening')
    await expect(playButton(page)).toHaveAccessibleName('Play')
    expect(await asked(page)).toEqual([])
    await page.reload()
    await expect(line(page)).toContainText('A1 Opening')
    await expect(playButton(page)).toHaveAccessibleName('Play')
    expect(await asked(page)).toEqual([])
  })

  test('says "Tap to play" when the browser holds the sound back', async ({ page, hasTouch }) => {
    const press = pressing(hasTouch)
    await page.addInitScript(() => {
      const play = window.HTMLMediaElement.prototype.play
      let held = false
      window.HTMLMediaElement.prototype.play = function () {
        if (held || !this.src.startsWith('http')) return play.call(this)
        held = true
        return Promise.reject(new window.DOMException('held back', 'NotAllowedError'))
      }
    })
    await page.goto('/')
    await press(page.getByRole('button', { name: /^Start with/ }))
    await expect(playButton(page)).toHaveAccessibleName('Tap to play')
    await press(line(page).getByRole('button', { name: 'Tap to play' }))
    await expect(playButton(page)).toHaveAccessibleName('Pause')
    await expect(line(page)).toContainText(/0:0[1-9]/)
  })

  test('an excerpt that does not load moves on, and says so', async ({ page, hasTouch }) => {
    await page.route('https://shop-audio.invalid/**/*_A1.mp3', (route) => route.fulfill({ status: 404, body: '' }))
    await page.goto('/')
    await pressing(hasTouch)(page.getByRole('button', { name: /^Start with/ }))
    await expect(page.locator('[data-part="Note"]')).toHaveText('That excerpt did not play. Next one.')
    await expect(line(page)).toContainText('B1 Closing')
    await expect(playButton(page)).toHaveAccessibleName('Pause')
  })

  test('a pause pressed while a place still loads holds when its records arrive', async ({ page, hasTouch }) => {
    const press = pressing(hasTouch)
    await start(page, press)
    let release
    const held = new Promise((resolve) => { release = resolve })
    await page.route('**/api/shop/in-stock**', async (route) => { await held; await route.continue() })
    // In the bar below on a computer, at the top of the place on a phone.
    await press(page.getByRole('button', { name: 'Search', exact: true }).filter({ visible: true }))
    await page.getByRole('searchbox').fill('birdtape')
    await press(page.getByRole('button', { name: 'Go there and listen' }))
    await press(strip(page).getByRole('button', { name: 'Pause' }))
    release()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Birdtape')
    await expect(page.locator('[data-part="RecordSheet"]').first()).toBeVisible()
    await page.waitForTimeout(1000) // the records are there: nothing starts by itself
    expect(await audible(page)).toBe(false)
    await expect(strip(page).getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  })

  test('the strip covers neither the bar nor the top, and closing it stops the sound', async ({ page, hasTouch }) => {
    const press = pressing(hasTouch)
    await start(page, press)
    await press(leavePlace(page))
    await expect(strip(page)).toBeVisible()
    const player = await strip(page).boundingBox()
    for (const name of ['Map', 'In stock', 'Search', 'Basket']) {
      const entry = await page.locator('footer').getByRole('button', { name, exact: true })
        .or(page.locator('footer').getByRole('link', { name, exact: true })).first().boundingBox()
      const apart = entry.y >= player.y + player.height || entry.y + entry.height <= player.y
        || entry.x >= player.x + player.width || entry.x + entry.width <= player.x
      expect(apart, `${name} is clear of the player`).toBe(true)
    }
    await press(page.getByRole('button', { name: 'Close the player' }))
    await expect(strip(page)).toHaveCount(0)
    expect(await audible(page)).toBe(false)
  })

  test('the strip opens the list that plays, with the record that plays in front', async ({ page, hasTouch }) => {
    const press = pressing(hasTouch)
    await page.goto('/')
    await press(page.locator('[data-part="BottomBar"]').getByRole('button', { name: 'In stock' }))
    await press(page.getByRole('button', { name: 'Newest' }))
    const row = page.locator('[data-part="RecordRow"]').nth(1)
    const title = await row.locator('b').textContent()
    await press(row.locator('button[data-sku]'))
    await press(playButton(page))
    await expect(playButton(page)).toHaveAccessibleName('Pause')
    await press(leavePlace(page))
    await press(strip(page).locator('.strip-title'))
    await expect(page.locator('[data-part="RecordSheet"] h2')).toHaveText(title)
    await expect(page.locator('.stop-line')).toContainText('Record 2 of')
  })

  test('the heart keeps a record on this device and tells nobody', async ({ page, hasTouch }) => {
    const press = pressing(hasTouch)
    await start(page, press)
    await page.waitForLoadState('networkidle')
    const after = []
    page.on('request', (request) => after.push(request.url()))
    const heart = page.getByRole('button', { name: /^(Keep this record|Kept on this device)/ })
    await press(heart)
    await expect(heart).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('[data-part="Note"]')).toContainText('Kept on this device. Find it in the Menu.')
    expect(after.filter((url) => !url.includes('shop-audio.invalid'))).toEqual([])
    const title = await page.locator('[data-part="RecordSheet"] h2').innerText()
    await press(page.getByRole('button', { name: 'See kept records' }))
    await expect(page.locator('[data-part="KeptPage"]')).toContainText('On this device only')
    await page.reload()
    await expect(page.locator('[data-part="KeptPage"]')).toContainText(title)
  })

  test('calls Google neither before Play nor once videos are switched off', async ({ page, hasTouch }) => {
    const press = pressing(hasTouch)
    const google = watchGoogle(page)
    await selection(page, 'meadow')
    await expect(page.getByRole('button', { name: /^Play the video/ })).toBeVisible()
    expect(google).toEqual([])
    await page.goto('/#youtube-choice')
    await press(page.getByRole('dialog', { name: 'Play videos from YouTube?' }).getByRole('button', { name: 'No thanks' }))
    await selection(page, 'meadow')
    await expect(inFront(page, 'SelectionSleeve').getByText('Videos are switched off.')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Play the video/ })).toHaveCount(0)
    expect(google).toEqual([])
    expect(await asked(page)).toEqual([])
  })

  test('shows the video at the first tap, at least 200 by 200, and pauses it when left', async ({ page, hasTouch }) => {
    const press = pressing(hasTouch)
    await selection(page, 'meadow')
    await press(page.getByRole('button', { name: /^Play the video/ }))
    await expect.poll(() => page.evaluate(() => window.playingVideo)).toBeTruthy()
    await expect(playButton(page)).toHaveAccessibleName('Pause')
    const box = await page.locator('.youtube-frame').boundingBox()
    expect(box.width).toBeGreaterThanOrEqual(200)
    expect(box.height).toBeGreaterThanOrEqual(200)
    await press(leavePlace(page))
    await expect.poll(() => page.evaluate(() => window.playingVideo ?? null)).toBeNull()
    await expect(strip(page)).toHaveCount(0)
  })

  test('says so when YouTube does not play a video here, and the next record can still be heard', async ({ page, hasTouch }) => {
    const press = pressing(hasTouch)
    await page.addInitScript(() => { window.refusesVideos = true })
    await selection(page, 'meadow')
    const sleeve = inFront(page, 'SelectionSleeve')
    await expect(sleeve.locator('.sel-disc img')).toBeVisible()
    const [disc, picture] = await Promise.all(['.sel-disc', '.sel-disc img'].map((part) => sleeve.locator(part).boundingBox()))
    expect(Math.abs(picture.height - disc.height)).toBeLessThan(1) // it covers the drawn record, and nothing under it
    await press(page.getByRole('button', { name: /^Play the video/ }))
    await expect(inFront(page, 'SelectionSleeve').getByText('This video does not play here.')).toBeVisible()
    await expect(page.locator('.youtube-frame')).toHaveCount(0)
    await page.evaluate(() => { window.refusesVideos = false })
    await press(page.getByRole('button', { name: /^Next/ }))
    await press(page.getByRole('button', { name: /^Play the video/ }))
    await expect.poll(() => page.evaluate(() => window.playingVideo)).toBeTruthy()
  })
})
