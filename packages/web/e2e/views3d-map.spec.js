// What a visitor does on the three maps.
import { readFileSync } from 'node:fs'
import { expect, leavePlace, test } from './fixtures.js'
import { SWITCH, inside, onMap, overlay, places, press, ready, settled } from './views3d-tools.js'

const data = (name) => JSON.parse(readFileSync(new URL(`../../pipeline/tests/fixtures/world_map/expected/${name}.json`, import.meta.url)))
const MAP = data('map')
const CITIES = data('cities').cities
const nameOf = (slug) => MAP.genres.find((g) => g.slug === slug).name
const heading = (page) => page.getByRole('heading', { level: 1 })
const toMap = (page) => leavePlace(page).click()

test.setTimeout(420_000)

/** A place whose name and sleeve are both on the map, and a spot of its ground that no
 * other hill covers. */
async function pick(page, seen) {
  for (const hit of seen.hits) {
    // A family may bear the name of one of its genres.
    const boxes = seen.boxes.filter((b) => b.id === hit.id && b.kind !== 'family')
    if (boxes.length < 2) continue
    const reach = Math.max(22, hit.r) * 0.8
    const spots = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [Math.cos(k * Math.PI / 4) * reach, Math.sin(k * Math.PI / 4) * reach])
    for (const [dx, dy] of spots) {
      const [x, y] = [hit.x + dx, hit.y + dy]
      if (seen.boxes.some((b) => inside(b, x, y))) continue
      if (seen.hits.some((o) => o.id !== hit.id && Math.hypot(o.x - x, o.y - y) <= Math.max(22, o.r))) continue
      const centres = [...boxes.map((b) => [b.x + b.w / 2, b.y + b.h / 2]), [x, y]]
      const points = []
      for (const [cx, cy] of centres) points.push(await onMap(page, cx, cy))
      if (points.every(Boolean)) return { id: hit.id, sleeve: points[0], name: points[1], ground: points[2] }
    }
  }
  return null
}

test('the dots of the cities are painted where a finger finds them', async ({ page }) => {
  await page.goto('/?view=earth&city=kessel')
  await ready(page, 'earth')
  await toMap(page)
  await settled(page)
  // Drawn again after a picture was on screen: that is when an engine may scale twice.
  await page.getByRole('button', { name: 'Zoom out' }).click()
  const { hits } = await settled(page)
  const painted = await overlay(page).evaluate((canvas, dots) => {
    const ratio = canvas.width / canvas.clientWidth
    const context = canvas.getContext('2d')
    return dots
      .filter(({ x, y }) => x > 0 && y > 0 && x < canvas.clientWidth && y < canvas.clientHeight)
      .map(({ id, x, y }) => ({ id, ink: context.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data[3] > 0 }))
  }, hits)
  expect(painted.length).toBeGreaterThan(1)
  expect(painted.filter((dot) => !dot.ink)).toEqual([])
})

test('the map shows what can be bought, and only that', async ({ page, request }) => {
  await page.goto('/')
  await ready(page)
  const { counts } = await (await request.get('/api/shop/genres')).json()
  await expect.poll(async () => (await places(page)).sleeves).toBeGreaterThan(0)
  const { words } = await places(page)
  const numbered = words.filter((w) => / \d+$/.test(w))
  expect(numbered.length).toBeGreaterThan(0)
  for (const word of numbered) {
    const [, name, n] = word.match(/^(.*) (\d+)$/)
    expect(counts[MAP.genres.find((g) => g.name === name).slug], word).toBe(Number(n))
  }
})

test('the families are named over their hills, the genres with records stay named', async ({ page, isMobile }) => {
  await page.goto('/')
  await ready(page)
  await expect.poll(async () => (await places(page)).sleeves).toBeGreaterThan(0)
  const seen = await settled(page)
  const families = seen.boxes.filter((b) => b.kind === 'family')
  if (isMobile) expect(families.length).toBeGreaterThan(0)
  else expect(families.map((b) => b.id).sort()).toEqual(MAP.families.map((f) => f.id).sort())
  for (const a of families) {
    for (const b of seen.boxes.filter((other) => other !== a)) {
      const apart = a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h
      expect(apart, `${a.id} over ${b.id}`).toBe(true)
    }
  }
})

test('with the shop off there is no number and no sleeve on the map', async ({ page }) => {
  await page.route('**/api/shop/status*', async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ json: { ...await answer.json(), mode: 'off' } })
  })
  await page.goto('/')
  await ready(page)
  const seen = await settled(page)
  expect(seen.words.length).toBeGreaterThan(0)
  expect(seen.words.filter((w) => / \d+$/.test(w))).toEqual([])
  expect(seen.sleeves).toBe(0)
})

test('a tap on a hill, on its name or on its sleeve opens it', async ({ page, hasTouch }) => {
  await page.goto('/')
  await ready(page)
  await expect.poll(async () => (await places(page)).sleeves).toBeGreaterThan(0)
  for (const part of ['sleeve', 'name', 'ground']) {
    const found = await pick(page, await settled(page))
    expect(found, 'a place with a name and a sleeve on screen').toBeTruthy()
    await press(page, hasTouch, found[part].x, found[part].y)
    await expect(heading(page), part).toHaveText(nameOf(found.id))
    await expect(page).toHaveURL(new RegExp(`genre=${found.id}`))
    await toMap(page)
    // The home of the map, or the visitor's walk after another place.
    await expect(heading(page)).toHaveText(/^(Tap a place\. Hear it\.|Your walk)$/)
  }
})

test('a tap on a land of the planet opens it', async ({ page, hasTouch }) => {
  await page.goto('/?view=planet')
  await ready(page, 'planet')
  const seen = await settled(page)
  let at = null
  for (const hit of seen.hits) {
    // Beside the name and the sleeve: the land itself.
    for (const dy of [-44, 44, -60]) {
      if (at || seen.boxes.some((b) => inside(b, hit.x, hit.y + dy))) continue
      const point = await onMap(page, hit.x, hit.y + dy)
      if (point && Math.abs(hit.x - seen.focus.x) < 120 && Math.abs(hit.y - seen.focus.y) < 120) at = { ...point, id: hit.id }
    }
  }
  expect(at, 'a land near the middle').toBeTruthy()
  await press(page, hasTouch, at.x, at.y)
  await expect(page).toHaveURL(/genre=/)
  const slug = new URL(page.url()).searchParams.get('genre')
  await expect(heading(page)).toHaveText(nameOf(slug))
})

test('a tap on the dot of a city opens it', async ({ page, hasTouch }) => {
  const [city] = CITIES
  await page.goto(`/?view=earth&lat=${city.lat}&lng=${city.lng}&zoom=1`)
  await ready(page, 'earth')
  await expect.poll(async () => (await places(page)).hits.some((h) => h.id === city.id)).toBe(true)
  const seen = await settled(page)
  const hit = seen.hits.find((h) => h.id === city.id)
  const point = await onMap(page, hit.x, hit.y)
  expect(point).toBeTruthy()
  await press(page, hasTouch, point.x, point.y)
  await expect(heading(page)).toHaveText(city.name)
  await expect(page).toHaveURL(new RegExp(`city=${city.id}`))
})

test('the credit of the record shop map is on the Earth, without a press', async ({ page }) => {
  await page.goto('/?view=earth')
  await ready(page, 'earth')
  await expect(page.getByRole('link', { name: '© OpenStreetMap contributors' }))
    .toHaveAttribute('href', 'https://www.openstreetmap.org/copyright')
})

test('arrows move the map and say what is in the middle, Enter opens it', async ({ page }) => {
  await page.goto('/')
  await ready(page)
  await settled(page)
  const before = (await places(page)).camera
  await overlay(page).focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowDown')
  await settled(page)
  const after = (await places(page)).camera
  expect(after.x).toBeGreaterThan(before.x)
  expect(after.z).toBeGreaterThan(before.z)
  const said = page.locator('.sr[role="status"]')
  await expect(said).not.toHaveText('')
  const words = (await said.textContent()).trim()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/genre=/)
  expect(words).toContain((await heading(page).textContent()).trim())
})

test('the buttons and the keys zoom; from far away a family name flies to its hills', async ({ page, hasTouch }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await ready(page)
  await settled(page)
  const start = (await places(page)).camera.d
  await overlay(page).focus()
  await page.keyboard.press('+')
  await expect.poll(async () => (await places(page)).camera.d).toBeLessThan(start)
  for (let i = 0; i < 6; i++) await page.getByRole('button', { name: 'Zoom out' }).click()
  const far = await settled(page)
  const families = MAP.families.map((f) => f.name)
  expect(far.words.length).toBeGreaterThan(2)
  expect(far.words.filter((w) => !families.includes(w))).toEqual([])
  let box = null
  for (const b of far.boxes) box ??= await onMap(page, b.x + b.w / 2, b.y + b.h / 2)
  await press(page, hasTouch, box.x, box.y)
  await expect.poll(async () => (await places(page)).camera.d).toBeLessThan(far.camera.d)
  await expect(page).toHaveURL('/')
})

test('dragging moves the map and opens nothing; the address of the Earth follows the visitor', async ({ page }) => {
  await page.goto('/?view=earth')
  await ready(page, 'earth')
  await settled(page)
  await expect(page).toHaveURL(/\?view=earth$/)
  const before = (await places(page)).camera
  const at = await onMap(page, before ? (await places(page)).focus.x : 0, (await places(page)).focus.y)
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x - 90, at.y + 30, { steps: 6 })
  await page.mouse.up()
  await expect(page).toHaveURL(/lat=-?[\d.]+&lng=-?[\d.]+&zoom=1/)
  const after = (await places(page)).camera
  expect(after.lng).toBeGreaterThan(before.lng)
  await expect(heading(page)).toHaveText('Tap a city. Hear it.')
})

test('two fingers zoom', async ({ page, context, browserName, hasTouch }) => {
  test.skip(browserName !== 'chromium' || !hasTouch, 'touches with two fingers are sent through the Chromium debugging protocol')
  await page.goto('/?view=planet')
  await ready(page, 'planet')
  const seen = await settled(page)
  const { x, y } = await onMap(page, seen.focus.x, seen.focus.y)
  const cdp = await context.newCDPSession(page)
  const touch = (type, apart) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: apart === null ? [] : [{ x: x - apart, y, id: 0 }, { x: x + apart, y, id: 1 }],
  })
  await touch('touchStart', 30)
  for (const apart of [40, 55, 70]) await touch('touchMove', apart)
  await touch('touchEnd', null)
  await expect.poll(async () => (await places(page)).camera.r).toBeGreaterThan(seen.camera.r * 1.5)
  await expect(heading(page)).toHaveText('Tap a land. Hear it.')
})

// The draw calls of the graphics card: none while nothing happens, few for each picture.
function countDraws() {
  window.__draws = 0
  for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
    const draw = WebGL2RenderingContext.prototype[name]
    WebGL2RenderingContext.prototype[name] = function (...args) {
      window.__draws++
      return draw.apply(this, args)
    }
  }
}

test('nothing is drawn while nothing happens, and a picture takes few draw calls', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(countDraws)
  await page.goto('/')
  const most = { genres: 81, earth: 11, planet: 10 }
  for (const view of ['genres', 'earth', 'planet']) {
    if (view !== 'genres') await page.getByRole('button', { name: SWITCH[view], exact: true }).click()
    await ready(page, view)
    await settled(page)
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(2500)
    const still = await page.evaluate(() => window.__draws)
    await page.waitForTimeout(10_000)
    expect(await page.evaluate(() => window.__draws), `${view}: draw calls in 10 s without a touch`).toBe(still)
    await page.getByRole('button', { name: 'Zoom in' }).click()
    await expect.poll(() => page.evaluate(() => window.__draws)).toBeGreaterThan(still)
    await page.waitForTimeout(2500)
    const calls = await page.evaluate(() => window.__draws) - still
    test.info().annotations.push({ type: 'draw calls', description: `${view}: ${calls}` })
    console.log('draw calls of one picture', view, calls)
    expect(calls).toBeLessThanOrEqual(most[view])
  }
})

test('the shop read again a minute later, with nothing new, draws nothing', async ({ page }) => {
  await page.clock.install()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(countDraws)
  await page.goto('/?view=planet')
  await ready(page, 'planet')
  await settled(page)
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(2500)
  const still = await page.evaluate(() => window.__draws)
  const read = page.waitForResponse('**/api/shop/genres')
  await page.clock.runFor(60_000)
  await read
  await page.waitForTimeout(2500)
  expect(await page.evaluate(() => window.__draws)).toBe(still)
})

test('with reduced motion the camera jumps', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await ready(page)
  await settled(page)
  const jumped = await page.evaluate(() => {
    document.querySelector('button[aria-label="Zoom in"]').click()
    return document.querySelector('.world-overlay').places().flying
  })
  expect(jumped).toBe(false)
})

// The scene is built with the layout of the screen: a shared link is framed like a tap.
for (const view of ['genres', 'planet']) {
  test(`a link to a place of the ${view} map stands as close as a tap on it`, async ({ page }) => {
    await page.goto(view === 'genres' ? '/' : `/?view=${view}`)
    await ready(page, view)
    await page.locator('[data-part="HomePanel"] .btn-dark').click()
    await expect(page).toHaveURL(/genre=/)
    const tapped = (await settled(page)).camera
    await page.reload()
    await ready(page, view)
    const linked = (await settled(page)).camera
    const near = view === 'genres' ? 'd' : 'r'
    expect(linked[near]).toBeCloseTo(tapped[near], 0)
  })
}

test('on a computer no name or sleeve is drawn under the panel or the bar', async ({ page, isMobile }) => {
  test.skip(isMobile, 'on a phone nothing stands over the map but the covered sides')
  await page.setViewportSize({ width: 1024, height: 768 }) // a small computer: the card takes much of it
  for (const view of ['genres', 'planet', 'earth']) {
    await page.goto(view === 'genres' ? '/' : `/?view=${view}`)
    await ready(page, view)
    const { boxes } = await settled(page)
    const covers = await overlay(page).evaluate((canvas) => {
      const origin = canvas.getBoundingClientRect()
      return [...document.querySelectorAll('.home-side, [data-part="BottomBar"]')].map((element) => {
        const box = element.getBoundingClientRect()
        return { x: box.x - origin.x, y: box.y - origin.y, w: box.width, h: box.height }
      })
    })
    expect(covers.length).toBe(2)
    const under = boxes.filter((b) => covers.some((c) => b.x < c.x + c.w && b.x + b.w > c.x && b.y < c.y + c.h && b.y + b.h > c.y))
    expect(under.map((b) => b.id), view).toEqual([])
  }
})

test('a slow map says that it is coming, and then comes', async ({ page }) => {
  let send
  const held = new Promise((resolve) => { send = resolve })
  await page.route('**/data/map.json*', async (route) => {
    await held
    await route.continue()
  })
  await page.goto('/', { waitUntil: 'commit' })
  await expect(page.locator('[data-part="SceneNote"]')).toHaveText('Drawing the world…')
  send()
  await ready(page)
  await expect(page.locator('[data-part="SceneNote"]')).toBeHidden()
})

test('without the borders the Earth keeps its cities and can ask again', async ({ page }) => {
  let broken = true
  await page.route('**/geo/countries-110m.json', (route) => (broken ? route.abort() : route.continue()))
  await page.goto('/?view=earth')
  await ready(page, 'earth')
  const note = page.locator('[data-part="Note"]')
  await expect(note).toContainText('The map did not load.')
  broken = false
  const asked = page.waitForResponse('**/geo/countries-110m.json')
  await note.getByRole('button', { name: 'Try again' }).click()
  expect((await asked).ok()).toBe(true)
  await expect(note).toBeHidden()
})

test('without the code of the map the flat map stands, and the world can be asked again', async ({ page }) => {
  let broken = true
  await page.route(/\/(assets|src\/components)\/WorldCanvas/, (route) => (broken ? route.abort() : route.continue()))
  await page.route('**/index.html?now=*', (route) => (broken ? route.abort() : route.continue()))
  await page.goto('/?view=earth')
  const note = page.locator('[data-part="Note"]')
  await expect(note).toContainText('The map did not load.')
  await expect(page.getByRole('button', { name: /^Start with/ })).toBeVisible()
  // Still out of reach: the page stays, and says it again.
  await note.getByRole('button', { name: 'Try again' }).click()
  await expect(note).toContainText('The map did not load.')
  broken = false
  await note.getByRole('button', { name: 'Try again' }).click()
  await ready(page, 'earth')
  await expect(note).toBeHidden()
})

test('a year in the address fades what came later, and can be left', async ({ page, isMobile }) => {
  await page.goto('/?year=1980')
  await ready(page)
  const later = MAP.genres.filter((g) => g.year > 1980).map((g) => g.name)
  const seen = await settled(page)
  expect(seen.words.map((w) => w.replace(/ \d+$/, '')).filter((w) => later.includes(w))).toEqual([])
  if (isMobile) {
    await expect(page.getByText('The map in 1980')).toBeVisible()
    await page.getByRole('button', { name: 'Show all years' }).click()
    await expect(page).toHaveURL('/')
  } else {
    const slider = page.getByRole('slider', { name: /^The map in/ })
    await expect(slider).toHaveValue('1980')
    await slider.press('ArrowRight')
    await expect(page).toHaveURL(/year=1981/)
    await slider.press('End')
    await expect(page).toHaveURL('/')
  }
})
