// The frame at every size, and what a visitor does with it:
// nothing off the screen, controls of 44 px, Back, keys, taps and swipes.
import { expect, test } from './fixtures.js'

const SIZES = [[390, 844], [390, 664], [375, 667], [844, 390], [1440, 900], [320, 568], [320, 256]]

const press = (locator) => (test.info().project.use.hasTouch ? locator.tap() : locator.click())
const heading = (page) => page.getByRole('heading', { level: 1 })
const sheet = (page) => page.locator('[data-part="RecordSheet"] h2')
const back = (page) => page.locator('[data-part="TopBar"] .back')
const computer = (page) => page.viewportSize().width >= 1000
/** What a computer cannot show: its top bar has no back button over a place. */
async function expectBack(page, name) {
  if (computer(page)) await expect(page.locator('[data-part="Stop"]').getByRole('button', { name: 'Close', exact: true })).toBeVisible()
  else await expect(back(page)).toHaveText(name)
}
const bar = (page, name) => page.locator('[data-part="BottomBar"]').getByRole('button', { name })

/** Controls of the shell that stand off the screen, or are smaller than a finger. */
function faults(page) {
  return page.evaluate(() => {
    const found = []
    const shell = '[data-part="TopBar"], [data-part="BottomBar"], [data-part="HomePanel"], [data-part="MapButtons"], [data-part="StopNav"], .stop-head, .page-head, .search-form, [data-part="MenuPage"] > .rows'
    for (const area of document.querySelectorAll(shell)) {
      for (const el of area.querySelectorAll('button, a, input')) {
        const box = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        if (!box.width || style.visibility === 'hidden' || el.closest('[inert], .sr')) continue
        const name = (el.getAttribute('aria-label') || el.textContent).trim()
        if (box.left < -0.5 || box.right > window.innerWidth + 0.5) found.push(`${name} off screen`)
        if (box.width < 43.5 || box.height < 43.5) found.push(`${name} ${box.width}x${box.height}`)
      }
    }
    if (document.documentElement.scrollWidth > window.innerWidth) found.push('the page scrolls sideways')
    return found
  })
}

test('home, place, search and menu fit every size, with controls of 44 px', async ({ page }) => {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height })
    const at = `${width}x${height}`
    // A new visit: after two places the home says "Your walk". Opening the same
    // address again is a reload, which keeps the page: leave the site first.
    await page.evaluate(() => sessionStorage.clear()).catch(() => {})
    await page.goto('about:blank')
    await page.goto('/')
    await expect(page.getByRole('button', { name: /^Start with / }), at).toBeVisible()
    expect(await faults(page), `home ${at}`).toEqual([])
    await page.goto('/?genre=meadow')
    await expect(sheet(page), at).toBeVisible()
    expect(await faults(page), `place ${at}`).toEqual([])
    await press(page.locator('[data-part="TopBar"], .app-bottom').getByRole('button', { name: /^Search/ }).first())
    await expect(page.locator('#search-field'), at).toBeFocused()
    expect(await faults(page), `search ${at}`).toEqual([])
    await page.goto('/?genre=signal')
    await expect(sheet(page), at).toBeVisible()
    await page.goto('about:blank')
    await page.goto('/')
    // A very small window has no map: it keeps the list's own title.
    await expect(heading(page), at).toHaveText(height < 320 ? 'Pick a place. Hear it.' : 'Your walk')
    expect(await faults(page), `your walk ${at}`).toEqual([])
    await press(page.getByRole('button', { name: 'Menu', exact: true }))
    await expect(heading(page)).toHaveText('Disco World')
    expect(await faults(page), `menu ${at}`).toEqual([])
  }
})

test('nothing covers the dock or the bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 })
  await page.goto('/?genre=meadow')
  await expect(sheet(page)).toBeVisible()
  const next = page.getByRole('button', { name: 'Next', exact: true })
  await next.click({ trial: true })
  await page.goto('/')
  for (const name of ['Map', 'In stock', 'Search', /^Basket/]) await bar(page, name).click({ trial: true })
})

test('the text and the first button stand before the 3D code arrives', async ({ page }) => {
  await page.route('**/assets/*.js', async (route) => {
    if (/WorldCanvas/.test(route.request().url())) return new Promise(() => {})
    return route.continue()
  })
  await page.goto('/', { waitUntil: 'commit' })
  await expect(heading(page)).toHaveText('Tap a place. Hear it.')
  await expect(page.getByRole('button', { name: /^Start with / })).toBeVisible()
  await expect(page.getByText('Drawing the world…')).toBeVisible()
})

test('the map can be skipped, and the address keeps no trace of it', async ({ page }) => {
  await page.goto('/')
  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: 'Skip the map' })
  if (!(await skip.evaluate((el) => el === document.activeElement))) await skip.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('main')).toBeFocused()
  await expect(page).toHaveURL('/')
})

test('a tap beside the sleeve steps, a swipe steps and is never a tap', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?genre=meadow')
  await expect(sheet(page)).toBeVisible()
  const first = await sheet(page).textContent()
  // Otherwise the tap can win the race with the inspection control and
  // miss a regression where its invisible hit area covers the whole row.
  const expand = page.locator('.vinyl-mini .vinyl-expand')
  await expect(expand).toBeVisible()
  const row = page.locator('.stop-row')
  const box = await row.boundingBox()
  const control = await expand.boundingBox()
  expect(control.height).toBeGreaterThanOrEqual(44)
  expect(control.y).toBeGreaterThan(box.y + 24)
  const tapAt = (x) => (test.info().project.use.hasTouch
    ? page.touchscreen.tap(x, box.y + 24) : page.mouse.click(x, box.y + 24))
  // The free space to the right of the compact viewer still steps.
  await tapAt(300)
  await expect(sheet(page)).not.toHaveText(first)
  await expect(page.locator('.stop-line')).toContainText('Record 2 of 5 in stock')
  await tapAt(3)
  await expect(sheet(page)).toHaveText(first)

  const swipe = async (from, to) => {
    await page.mouse.move(from, box.y + 24)
    await page.mouse.down()
    await page.mouse.move(to, box.y + 28, { steps: 4 })
    await page.mouse.up()
  }
  await swipe(300, 80)
  await expect(sheet(page)).not.toHaveText(first)
  await swipe(80, 300)
  await expect(sheet(page)).toHaveText(first)
  // Too short to step, and not a tap on the sleeve beside either.
  await swipe(385, 360)
  await expect(sheet(page)).toHaveText(first)
})

test('past the last card, Next names the next place', async ({ page }) => {
  await page.goto('/?genre=harbour')
  await expect(sheet(page)).toBeVisible()
  await press(page.getByRole('button', { name: 'Next', exact: true }))
  await expect(page.locator('.stop-line')).toHaveText('End of this visit')
  await expect(page.locator('[data-part="WhereNext"]')).toBeVisible()
  const next = page.locator('[data-part="StopNav"] [data-key="next"]')
  const name = await next.textContent()
  expect(name).not.toBe('Next')
  await press(next)
  await expect(heading(page)).toHaveText(name)
  await expectBack(page, 'Map')
})

test('Back and Forward keep the words, the scroll, the focus and the back button names', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 })
  await page.goto('/')
  await press(page.getByRole('button', { name: 'List of places' }))
  await expect(heading(page)).toHaveText('All places')
  const list = page.locator('[data-part="Page"]')
  const row = list.getByRole('button', { name: /^Signal/ })
  await row.scrollIntoViewIfNeeded()
  const scrolled = () => list.evaluate((el) => el.scrollTop)
  const at = await scrolled()
  await press(row)
  await expect(heading(page)).toHaveText('Signal')
  await expectBack(page, 'All places')

  await press(bar(page, 'Search').or(page.locator('[data-part="TopBar"]').getByRole('button', { name: 'Search' })).first())
  await page.locator('#search-field').fill('plume')
  await expect(back(page)).toHaveText('Signal')
  // The words are written into the history a moment after the last key.
  await expect.poll(() => page.evaluate(() => window.history.state?.page?.q)).toBe('plume')

  for (let i = 0; i < 2; i += 1) {
    await page.goBack() // the place
    await expect(heading(page)).toHaveText('Signal')
    await page.goBack() // all places
    await expect(heading(page)).toHaveText('All places')
    await expect.poll(scrolled).toBeGreaterThan(at - 4)
    await expect(row).toBeFocused()
    await page.goBack() // the map
    await expect(heading(page)).toHaveText('Tap a place. Hear it.')
    await page.goForward()
    await page.goForward()
    await page.goForward()
    await expect(page.locator('#search-field')).toHaveValue('plume')
  }
  await page.reload()
  await expect(page.locator('#search-field')).toHaveValue('plume')
  await expect(back(page)).toHaveText('Signal')
})

test('the views are chosen by tap, and by their keys', async ({ page }) => {
  await page.goto('/')
  const views = page.getByRole('group', { name: 'Views' })
  await press(views.getByRole('button', { name: 'Cities' }))
  await expect(heading(page)).toHaveText('Tap a city. Hear it.')
  await expect(page).toHaveURL('/?view=earth')
  await press(views.getByRole('button', { name: 'Planet' }))
  await expect(heading(page)).toHaveText('Tap a land. Hear it.')
  await page.keyboard.press('1')
  await expect(heading(page)).toHaveText('Tap a place. Hear it.')
  await page.keyboard.press('g')
  await expect(views.getByRole('button', { name: 'Cities' })).toHaveAttribute('aria-current', 'true')
  for (const key of ['3', '2', '1', 'g', 'g', 'g', '2', '1']) await page.keyboard.press(key)
  await expect(heading(page)).toHaveText('Tap a place. Hear it.')

  await page.keyboard.press('r')
  await expect(page.locator('[data-part="Stop"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(heading(page)).toHaveText('Tap a place. Hear it.')
  await page.keyboard.press('/')
  await expect(page.locator('#search-field')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(heading(page)).toHaveText('Tap a place. Hear it.')

  await page.keyboard.press('?')
  await expect(heading(page)).toHaveText('Keyboard')
  await page.getByRole('checkbox', { name: 'Use these keys' }).uncheck()
  await page.keyboard.press('Escape')
  await page.keyboard.press('2')
  await page.keyboard.press('r')
  await expect(heading(page)).toHaveText('Tap a place. Hear it.')
  await expect(views.getByRole('button', { name: 'Genres' })).toHaveAttribute('aria-current', 'true')
})

test('a city and a place are closed with a finger', async ({ page }) => {
  await page.goto('/?city=Port%20Amber')
  await expect(heading(page)).toHaveText('Port Amber')
  await expect(page).toHaveURL(/view=earth&city=portamber/)
  const close = back(page).or(page.locator('[data-part="Stop"]').getByRole('button', { name: 'Close', exact: true }))
  await press(close.first())
  await expect(heading(page)).toHaveText('Tap a city. Hear it.')
  await expect(page.getByRole('button', { name: 'Cities' })).toHaveAttribute('aria-current', 'true')
})

test('from a narrow window to a small computer, the search field stays readable and the zoom leaves the bar free', async ({ page }) => {
  await page.goto('/')
  await press(bar(page, 'Search').or(page.locator('[data-part="TopBar"]').getByRole('button', { name: 'Search' })).first())
  const field = page.locator('#search-field')
  await expect(field).toBeVisible()
  for (const [width, height] of [[769, 1024], [999, 700], [769, 420], [1000, 700], [1023, 700]]) {
    await page.setViewportSize({ width, height })
    await expect.poll(async () => (await field.boundingBox()).width, { message: `${width} by ${height}` }).toBeGreaterThanOrEqual(180)
    const faults = await field.evaluate((input) => {
      const zoom = document.querySelector('.zoom')?.getBoundingClientRect()
      const bar = document.querySelector('.app-bottom .bar')?.getBoundingClientRect()
      const covered = zoom?.width && bar?.width && zoom.left < bar.right && bar.left < zoom.right && zoom.top < bar.bottom && bar.top < zoom.bottom
      return [input.getBoundingClientRect().right > window.innerWidth && 'field off screen', covered && 'zoom over the bar'].filter(Boolean)
    })
    expect(faults, `${width} by ${height}`).toEqual([])
  }
})

test('held sideways, a page keeps its title and sentence apart on one line, in one column', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 })
  await page.goto('/')
  await press(bar(page, 'In stock'))
  const sentence = page.locator('.layer-page .sub')
  await expect(sentence).toContainText('at YOYAKU, Paris')
  const title = await heading(page).boundingBox()
  // Where the words themselves are: the box of a paragraph runs on behind a float.
  const said = await sentence.evaluate((p) => {
    const words = document.createRange()
    words.selectNodeContents(p)
    const { x, y } = words.getClientRects()[0]
    return { x, y }
  })
  expect(said.x).toBeGreaterThanOrEqual(title.x + title.width + 8)
  expect(said.y).toBeLessThan(title.y + title.height)
  // The column: 700 px in the middle, its margins included.
  expect(title.x).toBeCloseTo((844 - 700) / 2 + 20, 0)
})

test('the menu holds its rows one under the other', async ({ page }) => {
  await page.goto('/')
  await press(page.getByRole('button', { name: 'Menu', exact: true }))
  const menu = page.locator('[data-part="Page"]')
  for (const name of ['Take me anywhere', 'Kept records', 'Français / English']) {
    await expect(menu.getByRole('button', { name: new RegExp(`^${name}`) })).toBeVisible()
  }
  await expect(menu.getByRole('link', { name: 'Source code (AGPL-3.0)' })).toBeVisible()
  const boxes = await menu.locator('.rows .row, .site-rows a').evaluateAll((rows) => rows.map((r) => {
    const { top, bottom } = r.getBoundingClientRect()
    return [top, bottom]
  }))
  boxes.sort((a, b) => a[0] - b[0]).reduce((last, [top, bottom]) => {
    expect(top).toBeGreaterThanOrEqual(last - 0.5)
    return bottom
  }, 0)
  await press(menu.getByRole('button', { name: /^Français/ }))
  await expect(menu.getByRole('link', { name: 'Mentions légales' })).toHaveAttribute('href', '/fr/legal')
})
