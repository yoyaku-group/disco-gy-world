import process from 'node:process'
import { expect, silence, test } from './fixtures.js'

const widget = '[data-part="Vinyl"]'
const trigger = '.vinyl-expand'
const active = '.vinyl-sides [aria-pressed=true]'

test('one pressing, single player and a compact mobile entry', async ({ page, isMobile }) => {
  await page.route('https://shop-audio.invalid/**', (route) => route.fulfill({
    body: silence(240000), contentType: 'audio/wav', headers: { 'access-control-allow-origin': '*' },
  }))
  const calls = []
  await page.route('**/api/shop/vinyl/*', (route) => {
    const sku = route.request().url().split('/').pop()
    calls.push(sku)
    return route.fulfill({ json: { sku, disc_count: 2, assets: {}, tracklist: [
      { position: 'A1', title: 'Opening' }, { position: 'B1', title: 'Closing' },
      { position: 'C1', title: 'Without an excerpt' },
    ] } })
  })
  await page.goto('/?genre=meadow')
  await expect(page.locator(trigger)).toBeVisible()
  const cover = page.locator('.slot[data-front] .sleeve')
  if (isMobile) {
    const sleeve = await cover.boundingBox()
    expect(sleeve.width).toBeGreaterThan(80) // it follows the height of the phone
    expect(sleeve.height).toBe(sleeve.width)
    const label = await page.locator('.vinyl-mini span').boundingBox()
    expect(sleeve.x + sleeve.width).toBeLessThan(label.x)
    expect(calls).toHaveLength(1)
    await expect(page.locator(widget + ' canvas')).toHaveCount(0)
  } else {
    await expect(page.locator('.vinyl-inline')).toBeVisible()
    await expect(page.locator('[data-part="Vinyl"] .vinyl-paper')).toBeVisible()
    await expect(page.locator('[data-part="Vinyl"] canvas, .vinyl-plane')).toHaveCount(0)
    await expect(page.locator('.slot-record[data-front] + .slot')).not.toBeVisible()
    expect((await cover.boundingBox()).height).toBe((await page.locator(widget).boundingBox()).height)
  }
  await page.locator(trigger).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.vinyl-sides button')).toHaveCount(3)
  if (process.env.E2E_REQUIRE_3D === '1') await expect(dialog.locator('.vinyl-scene')).toHaveAttribute('data-live', 'true')
  await dialog.getByRole('button', { name: 'Side C' }).click()
  await expect(dialog.locator('li button')).toBeDisabled()
  await dialog.getByRole('button', { name: 'Side B' }).click()
  await expect(dialog.locator(active)).toHaveText('B')
  await expect(page.locator('[data-part="PlayButton"]')).toHaveAttribute('data-state', 'idle')
  await dialog.locator('li button').click()
  await expect(dialog.locator('.vinyl-turn')).toHaveAttribute('data-running', 'true')
  await dialog.locator('li button').click()
  await expect(dialog.locator('.vinyl-turn')).toHaveAttribute('data-running', 'false')
  await expect(dialog.locator('[data-position="B1"]')).toHaveAttribute('aria-current', 'true')
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('[data-part="TrackLine"]')).toContainText('B1 Closing')
  await expect(page.locator('[data-part="PlayButton"]')).toHaveAttribute('data-state', 'paused')
  await page.locator(trigger).click()
  await expect(dialog.locator(active)).toHaveText('B')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator(trigger)).toBeFocused()
  expect(calls).toHaveLength(1)
  if (isMobile) {
    await page.setViewportSize({ width: 844, height: 390 })
    await page.locator(trigger).click()
    await expect(dialog.locator('li button span').first()).toBeVisible()
    await expect(dialog.locator('.vinyl-now span').first()).toBeVisible()
    await expect(dialog.locator('.vinyl-progress i')).toHaveCSS('height', '3px')
    await dialog.getByRole('button', { name: 'Close' }).click()
  }
  await expect(page.locator('[data-part="PlayButton"]')).toHaveAttribute('data-state', 'paused')
})

test('the word of the shop decides the sleeve: a flat photo alone, or the label in its paper', async ({ page }) => {
  const picture = (colour) => `data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 9"><rect width="12" height="9" fill="${colour}"/></svg>`
  const says = [
    { viewer_state: 'still_image', assets: { still: picture('red') } },
    { cover_type: 'label_only', assets: { label_a: picture('red') }, display_sleeve: { sleeve_colour: 'kraft', holes_mode: 'two' } },
  ]
  const asked = []
  let tell
  const told = new Promise((done) => { tell = done })
  await page.route('**/api/shop/vinyl/*', async (route) => {
    const sku = route.request().url().split('/').pop()
    await told
    if (!asked.includes(sku)) asked.push(sku)
    return route.fulfill({ json: { sku, tracklist: [], assets: {}, ...says[asked.indexOf(sku)] } })
  })
  await page.goto('/?genre=meadow')
  const cover = page.locator('.slot[data-front] .cover')
  const share = () => cover.evaluate((paper) => paper.firstElementChild.getBoundingClientRect().width / paper.getBoundingClientRect().width)
  // The height of the row: what stands below it does not move under a finger.
  const row = () => page.locator('.pressing-row').evaluate((one) => one.offsetHeight)
  await expect(page.locator(widget)).toBeAttached()
  const before = await row()
  tell()
  await expect(cover.locator('img')).toHaveAttribute('src', says[0].assets.still)
  await expect(page.locator(widget)).toHaveCount(0)
  await expect.poll(share).toBeCloseTo(1, 1)
  await expect(cover.locator('img')).toHaveCSS('object-fit', 'contain')
  expect(await row()).toBe(before)
  await expect(page.locator('.slot[data-front] + .slot')).toHaveCSS('visibility', 'visible')
  await page.locator('[data-key="next"]').click()
  await expect(cover).toHaveAttribute('data-paper', 'kraft')
  await expect(page.locator(trigger)).toBeVisible()
  await expect.poll(share).toBeCloseTo(.3444, 2)
})

test('no WebGL, a missing edition and changing SKU leave a usable label and controls', async ({ page, isMobile }) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function(type, ...rest) {
      return type === 'webgl2' ? null : get.call(this, type, ...rest)
    }
  })
  await page.route('**/api/shop/vinyl/*', (route) => route.fulfill({ status: 503, json: {} }))
  await page.goto('/?genre=meadow')
  await expect(page.locator(trigger)).toBeVisible()
  const first = await page.locator(widget).getAttribute('data-sku')
  await page.locator('[data-key="next"]').click()
  await expect(page.locator(widget)).not.toHaveAttribute('data-sku', first)
  if (isMobile) await page.locator(trigger).click()
  await expect(page.locator(active)).toHaveText('A')
  await expect(page.locator('.vinyl-paper')).toBeVisible()
  await expect(page.locator('.vinyl-plane, .vinyl-disc, .vinyl-scene canvas')).toHaveCount(0)
  await page.locator('.vinyl-sides button').last().click()
  await expect(page.locator(active)).toHaveText('B')
})

test('select a cut directly, inspect another face and retain the same player', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the phone opens the dialog first')
  await page.route('https://shop-audio.invalid/**', (route) => route.fulfill({
    body: silence(240000), contentType: 'audio/wav', headers: { 'access-control-allow-origin': '*' },
  }))
  await page.addInitScript(() => {
    const start = HTMLMediaElement.prototype.play
    window.starts = []
    HTMLMediaElement.prototype.play = function() {
      if (this.src.includes('shop-audio.invalid')) window.starts.push(this)
      return start.call(this)
    }
  })
  await page.goto('/?genre=meadow')
  await expect(page.locator('.vinyl-plane, .vinyl-disc, .vinyl-scene')).toHaveCount(0)
  await page.locator(trigger).click()
  await page.locator('[data-position="A1"]').click()
  await expect(page.locator('.vinyl-turn')).toHaveAttribute('data-running', 'true')
  await page.getByRole('button', { name: 'Side B' }).click()
  await expect(page.locator('.vinyl-now')).toContainText('A1 Opening')
  await page.locator('.vinyl-now').click()
  await expect(page.locator('.vinyl-turn')).toHaveAttribute('data-running', 'false')
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(page.locator(active)).toHaveText('B')
  expect(await page.evaluate(() => window.starts.length)).toBe(1)
})
