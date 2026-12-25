import {
  test, expect, openSite, viewTab, genrePanel, records, recordList, idleRecord, expectPlaying, player,
  searchBox, crash, press, pressAt, pressSceneUntil, scenePicture,
} from './fixtures.js'

// What a visitor does, on every screen size. The fixtures also fail each test
// on an uncaught error and on a crashed part of the page.

test.describe('First visit', () => {
  test.use({ returning: false })

  test('welcomes the visitor, "Just explore" opens the world', async ({ page }) => {
    await page.goto('/')
    const welcome = page.getByRole('dialog', { name: 'Welcome to DiscoWorld' })
    await expect(welcome).toBeVisible()
    await welcome.getByText('Just explore').click()
    await expect(welcome).toBeHidden()
    await expect(searchBox(page)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Explore', exact: true })).toBeVisible()

    await page.reload()
    await expect(searchBox(page)).toBeVisible()
    await expect(welcome, 'the welcome screen is shown once').toBeHidden()
  })
})

test.describe('Loading', () => {
  test('names the site and offers a way past the header', async ({ page }) => {
    await openSite(page)
    await expect(page).toHaveTitle(/DiscoWorld/)
    await expect(page.getByRole('heading', { level: 1 })).toContainText('DiscoWorld')
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeAttached()
  })

  test('draws the 3D map', async ({ page }) => {
    await openSite(page)
    // The map has more than 50 000 colours, an empty scene less than a hundred.
    await expect.poll(async () => (await scenePicture(page)).colours).toBeGreaterThan(10_000)
  })

  test('says so and offers to retry when the world data cannot be loaded', async ({ page }) => {
    await page.route('**/data/world.json', route => route.fulfill({ status: 503, body: '' }))
    await page.goto('/')
    await expect(page.getByText('Failed to load: HTTP 503')).toBeVisible()
    await page.unroute('**/data/world.json')
    await page.getByRole('button', { name: 'Retry' }).click()
    await expect(searchBox(page)).toBeVisible()
  })

  // Safari also refuses what is still downloading when the visitor leaves.
  test('works without a side panel that cannot be downloaded', async ({ page }) => {
    await page.route('**/assets/RecommendationPanel-*.js', route => route.abort())
    const refused = page.waitForEvent('requestfailed', request => request.url().includes('/RecommendationPanel-'))
    await openSite(page)
    await refused
    await page.getByRole('button', { name: 'Explore', exact: true }).click()
    await expect(records(page).first()).toBeVisible()
  })
})

test.describe('YouTube', () => {
  test.use({ youtube: null })

  test('is asked for nothing before a yes, then plays the record', async ({ page, hasTouch }) => {
    const asked = []
    page.on('request', request => { if (/youtube|ytimg|google\.com/.test(new URL(request.url()).host)) asked.push(request.url()) })
    await openSite(page, '/?genre=detroittechno')
    const record = await idleRecord(page, 'Classic tracks')
    await press(record.row, hasTouch)
    await expect(player(page, record)).toBeVisible()
    expect(asked).toEqual([])

    await press(player(page, record).getByRole('button', { name: 'Play', exact: true }), hasTouch)
    const question = page.getByRole('dialog', { name: 'Play this video from YouTube?' })
    await expect(question).toBeVisible()
    expect(asked).toEqual([])
    await press(question.getByRole('button', { name: 'Allow and play' }), hasTouch)
    await expectPlaying(page, record)
  })
})

test.describe('Genres view', () => {
  test('Explore opens a genre with records', async ({ page }) => {
    await openSite(page)
    await page.getByRole('button', { name: 'Explore', exact: true }).click()
    await expect(genrePanel(page)).toBeVisible()
    await expect(records(page).first()).toBeVisible()
  })

  test('pressing a genre on the 3D map opens it', async ({ page, hasTouch }) => {
    test.fixme(true, 'known defect: the genre spheres never answer a press')
    await openSite(page)
    await pressSceneUntil(page, genrePanel(page), [
      [0.66, 0.7], [0.5, 0.62], [0.35, 0.45], [0.31, 0.76], [0.47, 0.74], [0.7, 0.5],
    ], hasTouch)
    await expect(genrePanel(page)).toBeVisible()
  })

  test('pressing a scene name on the map opens a genre of that scene', async ({ page, hasTouch }) => {
    test.fixme(true, 'known defect: the scene names look clickable but pressing them does nothing')
    await openSite(page)
    const box = await page.getByText('Psy Trance', { exact: true }).last().boundingBox()
    await pressAt(page, box.x + box.width / 2, box.y + box.height / 2, hasTouch)
    await expect(genrePanel(page).getByText('Psy Trance', { exact: true }).first()).toBeVisible()
  })

  test('search finds a genre, its records play', async ({ page, hasTouch }) => {
    await openSite(page)
    await searchBox(page).fill('detroit techno')
    await page.getByRole('listbox').getByRole('button', { name: /^Detroit Techno/ }).click()

    const panel = genrePanel(page)
    await expect(panel.getByRole('heading', { name: 'Detroit Techno' })).toBeVisible()
    for (const list of ['Discogs releases', 'Classic tracks']) {
      const record = await idleRecord(page, list)
      await press(record.row.locator('.title'), hasTouch)
      await expectPlaying(page, record)
    }

    await panel.getByRole('button', { name: 'Close genre panel' }).click()
    await expect(panel).toBeHidden()
  })

  test('a chosen record goes on when the Discogs list arrives', async ({ page, hasTouch }) => {
    let arrive
    const arrived = new Promise((resolve) => { arrive = resolve })
    await page.route('**/data/releases_preview.json', async (route) => {
      await arrived
      await route.continue()
    })
    await openSite(page, '/?genre=detroittechno')
    await expect(player(page)).toBeVisible()
    const record = await idleRecord(page, 'Classic tracks')
    await press(record.row.locator('.title'), hasTouch)
    await expectPlaying(page, record)

    arrive()
    await expect(recordList(page, 'Discogs releases')).toBeVisible()
    await expectPlaying(page, record)
  })

  test('a record shows its own cover', async ({ page }) => {
    const cover = 'https://i.discogs.com/cover.jpg'
    await page.route('**/api/artwork?*', (route) => {
      const [, second] = new URL(route.request().url()).searchParams.get('ids').split(',')
      return route.fulfill({ json: { artwork: { [second]: { thumb: cover } } } })
    })
    await openSite(page, '/?genre=detroittechno')
    // The Discogs releases are the first of the two lists.
    const picture = records(page).nth(1).locator('.release-art img')
    await expect(picture).toHaveAttribute('src', cover)
    await expect(picture).toHaveJSProperty('naturalWidth', 1)
    await expect(recordList(page, 'Discogs releases').locator('img')).toHaveCount(1)
  })

  test('search lists artists and labels', async ({ page }) => {
    await openSite(page)
    await searchBox(page).fill('house')
    const results = page.getByRole('listbox')
    for (const group of ['Genres', 'Artists', 'Labels']) {
      await expect(results.getByText(group, { exact: true })).toBeVisible()
    }
    await searchBox(page).press('Escape')
    await expect(results).toBeHidden()
  })

  test('search opens an artist', async ({ page }) => {
    await openSite(page)
    await searchBox(page).fill('ryder houston')
    await page.getByRole('listbox').getByRole('button', { name: /^Ryder Houston/ }).first().click()
    await expect(page.getByRole('heading', { name: 'Ryder Houston', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Close artist panel' }).click()
    await expect(page.getByRole('heading', { name: 'Ryder Houston', exact: true })).toBeHidden()
  })

  test('search opens a label', async ({ page }) => {
    await openSite(page)
    await searchBox(page).fill('warp records')
    await page.getByRole('listbox').getByRole('button', { name: /^Warp Records/ }).first().click()
    await expect(page.locator('.label-overlay').getByText('Warp Records', { exact: true })).toBeVisible()
  })

  test('the cross empties the search', async ({ page, hasTouch }) => {
    test.fixme(!hasTouch, 'known defect: the cross moves while it is pressed, so a mouse click misses it')
    await openSite(page)
    await searchBox(page).fill('house')
    const results = page.getByRole('listbox')
    await expect(results.getByText('Labels', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Clear search' }).click()
    await expect(results).toBeHidden()
    await expect(searchBox(page)).toHaveValue('')
  })
})

test.describe('Header', () => {
  // On a phone Login and Collection are outside the screen (see phone.spec.js).
  const use = (button, hasTouch) => hasTouch ? button.press('Enter') : button.click()

  test('there is no Login while the sign-in is closed', async ({ page }) => {
    const answered = page.waitForResponse('**/api/auth/config')
    await openSite(page)
    expect(await (await answered).json()).toEqual({ discogs: false })
    await expect(page.getByRole('button', { name: 'Share' }).first()).toBeAttached()
    await expect(page.getByRole('button', { name: 'Login' })).toHaveCount(0)
  })

  test('Login opens the login panel', async ({ page, hasTouch }) => {
    await page.route('**/api/auth/config', route => route.fulfill({ json: { discogs: true } }))
    await openSite(page)
    await use(page.getByRole('button', { name: 'Login' }), hasTouch)
    await expect(page.getByRole('dialog', { name: 'Connect' })).toBeVisible()
    await page.getByRole('button', { name: 'Close login panel' }).click()
    await expect(page.getByRole('dialog', { name: 'Connect' })).toBeHidden()
  })

  test('Collection opens the collection panel', async ({ page, hasTouch }) => {
    await openSite(page)
    await use(page.getByRole('button', { name: 'Collection', exact: true }), hasTouch)
    const passport = page.getByRole('dialog', { name: 'Collection Passport' })
    await expect(passport.getByRole('textbox', { name: 'Discogs username' })).toBeVisible()
    await passport.getByRole('button', { name: 'Close Collection Passport' }).click()
    await expect(passport).toBeHidden()
  })
})

test.describe('Earth view', () => {
  // The middle of a city where it is now, or null while something lies on top of it.
  const pointOf = city => city.evaluate((marker) => {
    const box = marker.getBoundingClientRect()
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
    return marker.contains(document.elementFromPoint(x, y)) ? { x, y } : null
  })

  test('pressing a city opens it with its music, as often as wanted', async ({ page, hasTouch }) => {
    await openSite(page, '/?view=earth')
    await expect(viewTab(page, 'Earth')).toHaveAttribute('aria-selected', 'true')

    // No other city is close enough to catch the press.
    const city = page.locator('.city-marker', { hasText: 'Johannesburg' })
    const heading = page.getByRole('heading', { name: 'Johannesburg', exact: true })
    for (let time = 1; time <= 2; time++) {
      // The globe turns and flies, so aim again until the press has reached the city.
      // On a phone the layer buttons move over it for a moment when its music starts.
      await expect(async () => {
        const point = await pointOf(city)
        expect(point, 'nothing lies on top of the city').not.toBeNull()
        await pressAt(page, point.x, point.y, hasTouch)
        await expect(heading.or(crash(page)).first()).toBeVisible({ timeout: 3000 })
      }).toPass({ timeout: 90_000 })
      await expect(heading).toBeVisible()
      await expect(page.getByRole('button', { name: /^Play Johannesburg — \d+ tracks$/ })).toBeVisible()
      await page.getByRole('button', { name: 'Close city panel' }).click()
      await expect(heading).toBeHidden()
    }
  })

  test('a shared city link opens that city', async ({ page }) => {
    await openSite(page, '/?city=berlin')
    await expect(viewTab(page, 'Earth')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('heading', { name: 'Berlin', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Play Berlin — \d+ tracks$/ })).toBeVisible()
  })
})

test.describe('Planet view', () => {
  test('pressing the planet opens a territory', async ({ page, hasTouch }) => {
    await openSite(page, '/?view=planet')
    await expect(viewTab(page, 'Planet')).toHaveAttribute('aria-selected', 'true')
    // A real press on the canvas: same picking code as for a visitor.
    const territory = page.getByText(/^elevation \d+%$/)
    await pressSceneUntil(page, territory, [
      [0.5, 0.45], [0.45, 0.3], [0.55, 0.3], [0.5, 0.25], [0.4, 0.45], [0.6, 0.45], [0.5, 0.6], [0.62, 0.35],
    ], hasTouch)
    await expect(territory).toBeVisible()

    // Its particles are drawn from the next picture on, one a second: small dots
    // around the visitor, which must not hide the planet.
    for (let second = 1; second <= 3; second++) {
      await page.waitForTimeout(1000)
      expect((await scenePicture(page)).bright).toBeLessThan(0.1)
    }

    await page.getByRole('button', { name: /^(×|Close.*)$/ }).first().click()
    await expect(territory).toBeHidden()
  })
})

test.describe('Shared links', () => {
  test('genre, view and year survive opening and reloading a link', async ({ page }) => {
    await openSite(page, '/?view=planet&genre=detroittechno&year=1995')
    for (const step of ['opened', 'reloaded']) {
      await expect(viewTab(page, 'Planet'), step).toHaveAttribute('aria-selected', 'true')
      await expect(page.locator('.genre-planet-container canvas'), step).toBeVisible()
      await expect(page).toHaveURL(url => ['view=planet', 'genre=detroittechno', 'year=1995']
        .every(part => url.search.includes(part)))
      if (step === 'opened') {
        await page.reload()
        await expect(searchBox(page)).toBeVisible()
      }
    }
    await openSite(page, '/?genre=detroittechno&year=1995')
    await expect(genrePanel(page).getByRole('heading', { name: 'Detroit Techno' })).toBeVisible()
    await expect(page.getByRole('slider', { name: 'Timeline year' })).toHaveValue('1995')
  })

  test('the copied link brings somebody else to the same place', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async (text) => { window.copiedLink = text } },
      })
    })
    await openSite(page, '/?genre=detroittechno&year=1995')
    await expect(genrePanel(page)).toBeVisible()
    await page.getByRole('button', { name: /^Share current view/ }).press('Enter')
    await expect(page.getByText('Link copied!')).toBeVisible()

    const link = await page.evaluate(() => window.copiedLink)
    await openSite(page, link)
    await expect(genrePanel(page).getByRole('heading', { name: 'Detroit Techno' })).toBeVisible()
    await expect(page.getByRole('slider', { name: 'Timeline year' })).toHaveValue('1995')
  })

  test('an unknown genre, city or year is ignored', async ({ page }) => {
    await openSite(page, '/?genre=no-such-genre&year=2027&view=nowhere')
    await expect(viewTab(page, 'Genres')).toHaveAttribute('aria-selected', 'true')
    await expect(genrePanel(page)).toBeHidden()
    // The slider stops at the last year whatever it is given: read the year beside it.
    await expect(page.locator('.year-label')).toHaveText('2026')

    await openSite(page, '/?city=no-such-city')
    await expect(viewTab(page, 'Genres')).toHaveAttribute('aria-selected', 'true')
  })

  test('a drift link starts the tour', async ({ page }) => {
    await openSite(page, '/?drift=1')
    await expect(page.getByRole('button', { name: /Stop Tour/ })).toBeVisible()
    await expect(genrePanel(page)).toBeVisible()
  })
})

test.describe('Second visit', () => {
  // The service worker answers from the second visit on. It is blocked in the other
  // tests, because what it asks for cannot be stubbed: here a proxy that does not
  // exist stops every request that leaves this machine.
  test.use({ serviceWorkers: 'allow', proxy: { server: 'http://127.0.0.1:9', bypass: '.localhost' } })

  test.beforeEach(async ({ page }) => {
    await openSite(page)
    await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
  })

  test('opens the world again', async ({ page }) => {
    await page.reload()
    await expect(searchBox(page)).toBeVisible()
  })

  test('opens the world after a visit that got stuck while loading', async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: 'stuck-data', value: '1', url: baseURL }]) // see preview.config.js
    await page.reload()
    await expect(page.getByText('non-linear musical exploration')).toBeVisible()
    await page.waitForTimeout(1000) // the data has started to arrive

    await context.clearCookies()
    await page.reload()
    await expect(searchBox(page)).toBeVisible()
  })
})
