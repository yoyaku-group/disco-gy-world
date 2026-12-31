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
    return route.fulfill({ json: { sku, assets: {}, tracklist: [
      { position: 'A1', title: 'Opening' }, { position: 'B1', title: 'Closing' },
      { position: 'C1', title: 'Without an excerpt' },
    ] } })
  })
  await page.goto('/?genre=meadow')
  await expect(page.locator(trigger)).toBeVisible()
  const cover = page.locator('.slot[data-front] .sleeve')
  if (isMobile) {
    await expect(cover).toHaveCSS('width', '48px')
    const sleeve = await cover.boundingBox()
    const label = await page.locator('.vinyl-mini span').boundingBox()
    expect(sleeve.x + sleeve.width).toBeLessThan(label.x)
    expect(calls).toEqual([])
    await expect(page.locator(widget + ' canvas')).toHaveCount(0)
  } else {
    await expect(page.locator('.vinyl-inline')).toBeVisible()
    await expect(page.locator('[data-part="Vinyl"] canvas')).toHaveCount(1)
    await expect(page.locator('.slot-record[data-front] + .slot')).not.toBeVisible()
    expect((await cover.boundingBox()).height).toBe((await page.locator(widget).boundingBox()).height)
  }
  await page.locator(trigger).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.vinyl-sides button')).toHaveCount(3)
  await expect(dialog.locator('canvas')).toHaveCount(1)
  await dialog.getByRole('button', { name: 'Side C' }).click()
  await expect(dialog.locator('li button')).toBeDisabled()
  await dialog.getByRole('button', { name: 'Side B' }).click()
  await expect(dialog.locator(active)).toHaveText('B')
  await expect(page.locator('[data-part="PlayButton"]')).toHaveAttribute('data-state', 'idle')
  await dialog.locator('li button').click()
  await expect(dialog.locator('.vinyl-disc')).toHaveAttribute('data-running', 'true')
  await dialog.locator('li button').click()
  await expect(dialog.locator('.vinyl-disc')).toHaveAttribute('data-running', 'false')
  await expect(dialog.locator('[data-position="B1"]')).toHaveAttribute('data-current', 'true')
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

test('no WebGL, a missing edition and changing SKU leave a usable disc', async ({ page, isMobile }) => {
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
  await expect(page.locator('.vinyl-disc canvas')).not.toHaveAttribute('data-drawn', 'true')
  await page.locator('.vinyl-sides button').last().click()
  await expect(page.locator(active)).toHaveText('B')
})

test('select a groove directly, inspect another face and retain the same player', async ({ page, isMobile }) => {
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
  const plane = page.locator('.vinyl-plane')
  await expect(plane.locator('[data-position="A1"]')).toHaveCount(1)
  await plane.click({ position: { x: 24, y: (await plane.boundingBox()).height / 2 } })
  await expect(page.locator('.vinyl-disc')).toHaveAttribute('data-running', 'true')
  await page.locator(trigger).click()
  await page.getByRole('button', { name: 'Side B' }).click()
  await expect(page.locator('.vinyl-now')).toContainText('A1 Opening')
  await page.locator('.vinyl-now').click()
  await expect(page.locator('.vinyl-disc')).toHaveAttribute('data-running', 'false')
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(page.locator(active)).toHaveText('B')
  expect(await page.evaluate(() => window.starts.length)).toBe(1)
})
