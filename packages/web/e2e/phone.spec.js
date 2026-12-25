import {
  test, expect, openSite, viewTab, genrePanel, records, recordList, player,
} from './fixtures.js'

// What must be reachable with a finger at iPhone size. The tests marked
// "phone layout:" describe the screen we want and fail on today's one: remove
// the mark when the screen is rebuilt.

// A trial click checks that the button is on screen and that nothing lies on
// top of it, without pressing it.
const reachable = locator => locator.click({ trial: true })

// Panels slide up from below the screen: measure them once they are in place.
async function restingBox(panel) {
  await panel.evaluate(element => Promise.all(element.getAnimations().map(slide => slide.finished)))
  return panel.boundingBox()
}

test.describe('Phone screen', () => {
  test('the three views can be tapped', async ({ page }) => {
    await openSite(page)
    for (const view of ['Earth', 'Planet', 'Genres']) {
      await viewTab(page, view).tap()
      await expect(viewTab(page, view)).toHaveAttribute('aria-selected', 'true')
    }
  })

  test('the views stay reachable while music plays', async ({ page }) => {
    await openSite(page, '/?genre=detroittechno')
    await expect(player(page)).toBeVisible()
    await genrePanel(page).getByRole('button', { name: 'Close genre panel' }).tap()
    await viewTab(page, 'Earth').tap()
    await expect(viewTab(page, 'Earth')).toHaveAttribute('aria-selected', 'true')
  })

  test('an open city can be closed with a finger', async ({ page }) => {
    await openSite(page, '/?city=berlin')
    await expect(page.getByRole('heading', { name: 'Berlin', exact: true })).toBeVisible()
    // The panel slides up from below the screen: tap() waits until it is in place.
    await page.getByRole('button', { name: 'Close city panel' }).tap()
    await expect(page.getByRole('heading', { name: 'Berlin', exact: true })).toBeHidden()
  })

  test('Share and Login are on screen', async ({ page }) => {
    test.fixme(true, 'phone layout: Share is cut and Login is outside the screen, on the right')
    await openSite(page)
    const { width } = page.viewportSize()
    for (const button of [
      page.getByRole('button', { name: /^Share current view/ }),
      page.getByRole('button', { name: 'Login' }),
    ]) {
      const box = await button.boundingBox()
      expect(box.x + box.width).toBeLessThanOrEqual(width)
      await reachable(button)
    }
  })

  test('the year and the scenes do not cover each other', async ({ page }) => {
    test.fixme(true, 'phone layout: the year slider lies on top of the Scenes button')
    await openSite(page)
    const slider = await page.getByRole('slider', { name: 'Timeline year' }).boundingBox()
    const scenes = await page.getByRole('button', { name: 'Toggle filters' }).boundingBox()
    const apart = slider.y + slider.height <= scenes.y || scenes.y + scenes.height <= slider.y
      || slider.x + slider.width <= scenes.x || scenes.x + scenes.width <= slider.x
    expect(apart).toBe(true)
  })

  test('the Drift button leaves the map free', async ({ page }) => {
    await openSite(page)
    const drift = page.getByRole('button', { name: /Drift/ }).first()
    const box = await drift.boundingBox()
    expect(box.height).toBeLessThanOrEqual(80)
    await reachable(drift)
  })

  test('the view buttons say what they are', async ({ page }) => {
    test.fixme(true, 'phone layout: the view buttons have neither icon nor name')
    await openSite(page)
    for (const view of ['Genres', 'Earth', 'Planet']) {
      await expect(viewTab(page, view).getByText(view)).toBeVisible()
    }
  })

  test('the player buttons can be tapped', async ({ page }) => {
    test.fixme(true, 'phone layout: the view buttons lie on top of the player buttons')
    await openSite(page, '/?genre=detroittechno')
    for (const name of [/^(Play|Pause)$/, 'Next track', 'Minimize player']) {
      await reachable(player(page).getByRole('button', { name }))
    }
  })

  test('the playing record is named on screen', async ({ page }) => {
    test.fixme(true, 'phone layout: the player has no room left for the artist and the title')
    await openSite(page, '/?genre=detroittechno')
    // The first record of this list takes over from the classic that opens the genre.
    await expect(recordList(page, 'Discogs releases')).toBeVisible()
    const [, artist] = (await player(page).getAttribute('aria-label')).match(/^Music player: (.+?) — /)
    const box = await player(page).getByText(artist, { exact: true }).locator('..').boundingBox()
    expect(box.width).toBeGreaterThanOrEqual(80)
  })

  test('an open genre is not covered by other buttons', async ({ page }) => {
    test.fixme(true, 'phone layout: Home, Explore and Auto Tour lie on top of the open genre')
    await openSite(page, '/?genre=detroittechno')
    const panel = await restingBox(genrePanel(page))
    for (const name of ['Home', 'Explore']) {
      const button = page.getByRole('button', { name, exact: true })
      if (!await button.isVisible()) continue
      const box = await button.boundingBox()
      expect(box.y + box.height, `${name} above the panel`).toBeLessThanOrEqual(panel.y)
    }
  })

  test('the last record of a genre can be tapped while music plays', async ({ page }) => {
    test.fixme(true, 'phone layout: the player lies on top of the last records of the list')
    await openSite(page, '/?genre=detroittechno')
    await expect(player(page)).toBeVisible()
    await reachable(records(page).last())
  })
})
