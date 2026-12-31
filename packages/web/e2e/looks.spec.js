// What a visitor sees and presses on screens of every size: signs a stylesheet must not take
// from another, panels and map that leave no hole and hide nothing, buttons that act.
import { expect, test } from './fixtures.js'
import { overlay, ready, settled } from './views3d-tools.js'

const style = (locator, name) => locator.evaluate((element, property) => getComputedStyle(element)[property], name)

test('the play buttons are filled', async ({ page }) => {
  await page.goto('/')
  const start = page.locator('[data-part="HomePanel"] .btn-dark .icon')
  await expect(start).toBeVisible()
  expect(await style(start, 'fill')).not.toBe('none')
  await page.goto('/?genre=meadow')
  const play = page.locator('[data-part="StopNav"] .stop-play .icon')
  await expect(play).toBeVisible()
  expect(await style(play, 'fill')).not.toBe('none')
})

test('a genre keeps its colour, and a place with records its mark', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'List of places' }).click()
  const row = page.locator('[data-part="Page"] .row', { hasText: 'Meadow' }).first()
  await expect(row).toContainText('in stock')
  expect(await style(row.locator('.dot'), 'backgroundImage')).toContain('radial-gradient')
  const colour = await style(row.locator('.dot'), 'backgroundColor')
  await page.getByRole('button', { name: 'In stock', exact: true }).click()
  const bin = page.locator('.bin-head h3', { hasText: 'Meadow' }).first().locator('.dot')
  await expect(bin).toBeVisible()
  expect(await style(bin, 'backgroundColor')).toBe(colour)
})

test('on a computer the header of a place shows Share as a sign beside Close', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone keeps Share in the top bar')
  await page.goto('/?genre=meadow')
  const share = page.locator('.stop-tools').getByRole('button', { name: 'Share' })
  await expect(share.locator('.icon-share')).toBeVisible()
  const [a, b] = await Promise.all([share.boundingBox(), page.locator('.stop-tools .close').boundingBox()])
  expect([Math.round(a.y), Math.round(a.height)]).toEqual([Math.round(b.y), Math.round(b.height)])
  expect(a.width).toBeLessThanOrEqual(48) // the sign only, the word is for screen readers
})

test('the whole heart of a record can be pressed', async ({ page }) => {
  await page.goto('/?genre=meadow')
  const heart = page.locator('[data-part="KeepButton"]').first()
  await expect(heart).toBeVisible()
  const under = await heart.evaluate((button) => {
    const box = button.getBoundingClientRect()
    return [4, box.height / 2, box.height - 4].map((y) => {
      const at = document.elementFromPoint(box.x + box.width / 2, box.y + y)
      return button.contains(at)
    })
  })
  expect(under).toEqual([true, true, true])
})

test('nothing pushes the row of sleeves aside', async ({ page }) => {
  await page.goto('/?genre=meadow')
  const front = page.locator('.slot[data-front]')
  await expect(front).toBeVisible()
  await settled(page)
  const { x } = await front.boundingBox()
  // As a screen reader or "Find on page" does, to show what it has found.
  await page.locator('.stop-track').evaluate((row) => row.lastElementChild.scrollIntoView({ inline: 'start' }))
  expect((await front.boundingBox()).x).toBe(x)
})

test('a video takes its own height, not that of a sleeve', async ({ page, isMobile }) => {
  // Where the sleeve is much higher than a video: a tall computer, a tablet.
  await page.setViewportSize(isMobile ? { width: 820, height: 1180 } : { width: 1440, height: 900 })
  await page.addInitScript(() => window.localStorage.setItem('world-youtube-choice',
    JSON.stringify({ choice: 'yes', at: new Date().toISOString(), text: 1 })))
  await page.goto('/?genre=darktunnel')
  await page.getByRole('button', { name: 'Hear the selection' }).click()
  const video = page.locator('.youtube-frame')
  await expect(video).toBeVisible()
  const title = page.locator('[data-part="SelectionSheet"] > h2')
  await expect(title).toBeVisible()
  // The title of the track stands right under the video, once the sheet has come in.
  await expect.poll(async () => {
    const [a, b] = await Promise.all([video.boundingBox(), title.boundingBox()])
    const gap = Math.round(b.y - (a.y + a.height))
    return gap >= 0 && gap < 48 ? 'close' : gap
  }, { timeout: 10_000 }).toBe('close')
})

// The sleeve of the design on a small and on a large computer.
for (const [width, height, sleeve] of [[1024, 768, 213], [1920, 1080, 232]]) {
  test(`at ${width} wide the card of our selection is as wide as its video and as high as a sleeve`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'a phone has one width for every card')
    await page.setViewportSize({ width, height })
    await page.goto('/?genre=darktunnel')
    await page.getByRole('button', { name: 'Hear the selection' }).click()
    await page.keyboard.press('Escape') // the question about YouTube
    const slot = page.locator('.slot[data-front]')
    const card = slot.locator('.sel-drawn')
    await expect(card.getByRole('button', { name: /^Play on YouTube/ })).toBeVisible()
    // As wide as the video that takes its place, and no bare paper in it or out of it.
    await expect.poll(async () => {
      const [a, b] = await Promise.all([slot.boundingBox(), card.boundingBox()])
      return [Math.round(b.width), Math.round(b.height), Math.round(a.height)]
    }).toEqual([480, sleeve, sleeve])
    // Its title stands clear of it, as the title of a record does of its sleeve.
    const sheet = page.locator('[data-part="SelectionSheet"]')
    await sheet.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)))
    const [over, title] = await Promise.all([slot.boundingBox(), sheet.locator('> h2').boundingBox()])
    expect(Math.round(title.y - (over.y + over.height))).toBeGreaterThanOrEqual(10)
  })
}

for (const [width, height] of [[1280, 720], [1440, 820]]) {
  test(`at ${width} by ${height} one whole sleeve and its vinyl stand side by side, and the page of the shop is offered once`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'a computer')
    await page.setViewportSize({ width, height })
    await page.goto('/?genre=meadow')
    const stop = page.locator('[data-part="Stop"]')
    await expect(stop.locator('[data-part="RecordSheet"]')).toBeVisible()
    // The selected sleeve and its own disc fit. No sliver of the next record.
    await expect.poll(() => stop.evaluate((column) => {
      const { right } = column.getBoundingClientRect()
      const seen = [...column.querySelectorAll('.slot, .vinyl-inline')].filter((slot) => getComputedStyle(slot).visibility === 'visible')
      return seen.map((slot) => slot.getBoundingClientRect().right <= right)
    })).toEqual([true, true])
    await expect(stop.locator('a[href*="/release/"]')).toHaveCount(1)
    // The words about the genre wait behind their line.
    const about = stop.getByRole('button', { name: /^About / })
    await expect(stop.locator('[data-part="PlaceText"]')).toHaveCount(0)
    await about.click()
    await expect(stop.locator('[data-part="PlaceText"]')).toBeVisible()
  })
}

test('on a small computer the delivery sentences of a record stand above the dock', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a computer')
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto('/?genre=meadow&record=ZZT-002')
  const sheet = page.locator('[data-part="RecordSheet"]')
  const sentence = sheet.getByText('Other countries: taxes and delivery are settled at checkout.')
  await expect(sentence).toBeVisible()
  await sheet.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)))
  await expect.poll(() => sentence.evaluate((element) => {
    const box = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(box.x + 5, box.y + box.height - 2))
  })).toBe(true)
})

test('Next waits while a place loads, and names the next place once the list is given up on', async ({ page }) => {
  await page.route('**/api/shop/in-stock?genre=meadow*', () => {}) // the list never answers
  await page.goto('/?genre=meadow')
  const next = page.locator('.stop-next')
  await expect(page.locator('.slot-loading')).toBeVisible()
  await expect(next).toHaveText('Next')
  await expect(next).toHaveAttribute('aria-disabled', 'true')
  await expect(next).toHaveAttribute('aria-disabled', 'false')
  await expect(next).not.toHaveText('Next')
  const name = (await next.textContent()).trim()
  await next.click()
  await expect(page.locator('[data-part="Stop"] h1')).toHaveText(name)
})

test('while a genre loads, its sleeve wears the family colour', async ({ page }) => {
  await page.route('**/api/shop/in-stock?genre=meadow*', () => {})
  await page.goto('/?genre=meadow')
  const sleeve = page.locator('.slot-loading > *')
  await expect(sleeve).toHaveCSS('background-image', /radial-gradient/)
  await expect(sleeve).not.toHaveCSS('--tint', '', { timeout: 2000 })
})

test('without 3D a computer keeps the flat map beside an open place', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone gives the place the whole screen')
  await page.route(/\/assets\/WorldCanvas.*\.js/, (route) => route.abort())
  await page.goto('/?genre=meadow')
  const map = page.locator('.app-map [data-part="FlatMap"]')
  await expect(map.locator('circle').first()).toBeVisible()
  const [a, b] = await Promise.all([map.boundingBox(), page.locator('[data-part="Stop"]').boundingBox()])
  expect(a.x + a.width).toBeLessThanOrEqual(b.x)
  await expect(map.getByRole('button')).toHaveCount(0) // a picture there: the lists are on the home
})

test('without 3D the home of a computer reaches the bottom of the window', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has its bar under the page')
  await page.route(/\/assets\/WorldCanvas.*\.js/, (route) => route.abort())
  await page.goto('/')
  await expect(page.locator('.flat-map circle').first()).toBeVisible()
  const home = await page.locator('[data-part="HomePanel"]').boundingBox()
  expect(Math.round(home.y + home.height)).toBe(page.viewportSize().height)
  // The bar stands over it and still works.
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'In stock' }).click()
  await expect(page.locator('.app')).toHaveAttribute('data-layer', 'page')
})

test('without 3D the flat map of a computer ends above the player', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has its player under the page')
  await page.route(/\/assets\/WorldCanvas.*\.js/, (route) => route.abort())
  await page.goto('/')
  await page.getByRole('button', { name: /^Start with / }).click()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  const strip = page.locator('.player-strip')
  await expect(strip).toBeVisible()
  const [map, player] = await Promise.all([page.locator('.home-page .flat-map').boundingBox(), strip.boundingBox()])
  expect(map.y + map.height).toBeLessThanOrEqual(player.y)
})

test('without 3D every dot of the flat map is drawn whole', async ({ page, isMobile }) => {
  await page.route(/\/assets\/WorldCanvas.*\.js/, (route) => route.abort())
  // The home, and on a computer the map that stands beside an open place.
  for (const address of isMobile ? ['/'] : ['/', '/?genre=meadow']) {
    await page.goto(address)
    const drawing = page.locator('[data-part="FlatMap"] svg').first()
    await expect(drawing.locator('circle').first()).toBeVisible()
    await expect.poll(() => drawing.evaluate((element) => {
      const frame = element.getBoundingClientRect()
      return [...element.querySelectorAll('circle')].filter((circle) => {
        const dot = circle.getBoundingClientRect()
        return dot.left < frame.left - 0.5 || dot.top < frame.top - 0.5 || dot.right > frame.right + 0.5 || dot.bottom > frame.bottom + 0.5
      }).length
    })).toBe(0)
  }
})

test('without 3D a note of a computer stands over the map, not over the title', async ({ page, context, isMobile }) => {
  test.skip(isMobile, 'a phone has its note under the top bar')
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.route(/\/assets\/WorldCanvas.*\.js/, (route) => route.abort())
  await page.goto('/')
  await expect(page.locator('.home-page .flat-map circle').first()).toBeVisible()
  await context.setOffline(true)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  const note = page.locator('[data-part="Note"]')
  await expect(note).toHaveText('You are offline. The map and your basket stay here.')
  const title = page.getByRole('heading', { level: 1, name: 'Pick a place. Hear it.' })
  await expect.poll(async () => {
    const [a, b] = await Promise.all([note.boundingBox(), title.boundingBox()])
    return a.x + a.width <= b.x || a.y + a.height <= b.y || a.y >= b.y + b.height
  }).toBe(true)
  await context.setOffline(false)
})

test('on a small computer the zoom stands clear of the player', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has no zoom beside a page')
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto('/?genre=meadow')
  await page.locator('[data-part="Stop"] [data-part="PlayButton"]').click()
  await page.locator('[data-part="Stop"] .close').click()
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'In stock' }).click()
  const strip = page.locator('.player-strip')
  await expect(strip).toBeVisible()
  const [zoom, player] = await Promise.all([page.locator('.zoom').boundingBox(), strip.boundingBox()])
  expect(zoom.y + zoom.height <= player.y || zoom.x >= player.x + player.width).toBe(true)
})

test('under the top bar of an open place no name or sleeve is drawn', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 }) // a tablet
  await page.goto('/?genre=meadow')
  await ready(page)
  const { boxes } = await settled(page)
  const bar = await overlay(page).evaluate((canvas) =>
    document.querySelector('.app-top').getBoundingClientRect().bottom - canvas.getBoundingClientRect().top)
  expect(boxes.filter((b) => b.y < bar).map((b) => b.id)).toEqual([])
})

// A genre without records says under the card what it is; a city without records has nothing more to say.
for (const [address, paper] of [['/?genre=darktunnel', 'sheet'], ['/?city=orrin', 'stop-rest']]) {
  test(`under an end card the paper goes on down to the dock: ${address}`, async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 }) // a tablet: much room under the card
    await page.goto(address)
    const card = page.locator('[data-part="WhereNext"]')
    await expect(card).toBeVisible()
    const [a, b] = await Promise.all([card.boundingBox(), page.locator('[data-part="Stop"] .dock').boundingBox()])
    const background = await page.evaluate(([x, y]) => {
      let element = document.elementFromPoint(x, y)
      while (element && getComputedStyle(element).backgroundColor === 'rgba(0, 0, 0, 0)') element = element.parentElement
      return element?.className
    }, [a.x + 4, (a.y + a.height + b.y) / 2])
    expect(background).toBe(paper)
  })
}

test('the signs of the bars and of a record keep the size of the design', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.goto('/?genre=meadow')
  const width = (selector) => page.locator(selector).first().evaluate((icon) => getComputedStyle(icon).width)
  await expect(page.locator('[data-part="KeepButton"]')).toBeVisible()
  for (const selector of ['[data-part="TopBar"] .top-tools .icon:not(.icon-share)', '.stop-next .icon', '[data-part="KeepButton"] .icon']) {
    expect(await width(selector), selector).toBe('24px')
  }
  await page.goto('/')
  expect(await width('[data-part="BottomBar"] .icon')).toBe('22px')
})

test('under a mouse the Buy button darkens, as designed', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has no hover')
  await page.goto('/?genre=deepquay&record=ZZT001')
  const buy = page.locator('[data-part="RecordDock"] button.buy')
  await expect(buy).toHaveCSS('background-color', 'rgb(194, 50, 28)')
  await buy.hover()
  await expect(buy).toHaveCSS('background-color', 'rgb(163, 40, 20)')
})

test('two fingers on the sleeve enlarge the page and leave the record in front', async ({ page, context, browserName, hasTouch }) => {
  test.skip(browserName !== 'chromium' || !hasTouch, 'touches with two fingers are sent through the Chromium debugging protocol')
  await page.goto('/?genre=meadow')
  const title = page.locator('[data-part="RecordSheet"] h2')
  await expect(title).toBeVisible()
  const first = await title.textContent()
  const sleeve = await page.locator('.stop-row').boundingBox()
  const x = Math.round(sleeve.x + sleeve.width / 2)
  const y = Math.round(sleeve.y + sleeve.height / 2)
  const cdp = await context.newCDPSession(page)
  const touch = (type, apart) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: apart === null ? [] : [{ x: x - apart, y, id: 0 }, { x: x + apart, y, id: 1 }],
  })
  await touch('touchStart', 20)
  for (const apart of [40, 60, 80, 100, 110]) await touch('touchMove', apart)
  await touch('touchEnd', null)
  await expect.poll(() => page.evaluate(() => window.visualViewport.scale)).toBeGreaterThan(1.5)
  await expect(title).toHaveText(first)
})
