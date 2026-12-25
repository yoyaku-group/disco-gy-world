import {
  test, expect, openSite, viewTab, genrePanel, idleRecord, expectPlaying, searchBox,
} from './fixtures.js'

const year = page => page.getByRole('slider', { name: 'Timeline year' })

test.describe('Keyboard shortcuts', () => {
  test.beforeEach(async ({ page }) => {
    await openSite(page)
    await expect(viewTab(page, 'Genres')).toHaveAttribute('aria-selected', 'true')
  })

  test('1, 2 and 3 choose a view, G goes round', async ({ page }) => {
    for (const [key, view] of [
      ['2', 'Earth'], ['3', 'Planet'], ['1', 'Genres'],
      ['g', 'Earth'], ['g', 'Planet'], ['g', 'Genres'],
    ]) {
      await page.keyboard.press(key)
      await expect(viewTab(page, view)).toHaveAttribute('aria-selected', 'true')
    }
  })

  test('R opens a genre, Escape closes it', async ({ page }) => {
    await page.keyboard.press('r')
    await expect(genrePanel(page)).toBeVisible()
    await expect(page.getByText(/^Now exploring /)).toBeAttached()
    await page.keyboard.press('Escape')
    await expect(genrePanel(page)).toBeHidden()
  })

  test('arrows move the year, Shift moves it by ten', async ({ page }) => {
    await expect(year(page)).toHaveValue('2026')
    await page.keyboard.press('ArrowLeft')
    await expect(year(page)).toHaveValue('2025')
    await page.keyboard.press('Shift+ArrowLeft')
    await expect(year(page)).toHaveValue('2015')
    await page.keyboard.press('ArrowRight')
    await expect(year(page)).toHaveValue('2016')
    await page.keyboard.press('Shift+ArrowRight')
    await page.keyboard.press('Shift+ArrowRight')
    // The slider stops at the last year whatever it is given: read the year beside it.
    await expect(page.locator('.year-label'), 'never past the last year').toHaveText('2026')
  })

  test('Space starts and stops the tour', async ({ page }) => {
    await page.keyboard.press('Space')
    await expect(page.getByRole('button', { name: /Stop Tour/ })).toBeVisible()
    await page.keyboard.press('Space')
    await expect(page.getByRole('button', { name: /Auto Tour/ })).toBeVisible()
  })

  test('P opens the panel of a dig path, and closes it', async ({ page }) => {
    const title = page.getByText('Creating Path', { exact: true })
    await page.keyboard.press('p')
    await expect(title).toBeVisible()
    await page.keyboard.press('p')
    await expect(title).toBeHidden()
  })

  test('? shows the list of shortcuts', async ({ page }) => {
    const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await page.keyboard.press('?')
    await expect(help).toBeVisible()
    await page.keyboard.press('?')
    await expect(help).toBeHidden()
  })

  test('/ and Ctrl+K go to the search, letters typed there are not shortcuts', async ({ page }) => {
    await page.keyboard.press('/')
    await expect(searchBox(page)).toBeFocused()
    await page.keyboard.type('gre')
    await expect(searchBox(page)).toHaveValue('gre')
    await expect(viewTab(page, 'Genres')).toHaveAttribute('aria-selected', 'true')
    await expect(genrePanel(page)).toBeHidden()

    await page.keyboard.press('Escape')
    await expect(searchBox(page)).not.toBeFocused()
    await page.keyboard.press('Control+k')
    await expect(searchBox(page)).toBeFocused()
  })

  test('many shortcuts in a row leave the site working', async ({ page }) => {
    for (const key of ['r', 'g', 'Escape', 'g', 'ArrowRight', 'g', 'r', 'Space', '2', '3', '1', 'Space', 'Escape']) {
      await page.keyboard.press(key)
    }
    await expect(viewTab(page, 'Genres')).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('r')
    await expect(genrePanel(page)).toBeVisible()
  })
})

test('Enter plays the record that has the focus', async ({ page }) => {
  await openSite(page, '/?genre=detroittechno')
  for (const list of ['Discogs releases', 'Classic tracks']) {
    const record = await idleRecord(page, list)
    await record.row.press('Enter')
    await expectPlaying(page, record)
  }
})

test('view buttons switch the view with the mouse', async ({ page }) => {
  await openSite(page)
  for (const view of ['Earth', 'Planet', 'Genres']) {
    await viewTab(page, view).click()
    await expect(viewTab(page, view)).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText(new RegExp(`^Switched to ${view === 'Genres' ? 'genre' : view.toLowerCase()} view$`))).toBeAttached()
  }
})
