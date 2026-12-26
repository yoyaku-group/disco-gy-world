// A thumb that taps on at the same point: Next stays Next from one record to the next,
// whatever the length of their titles, and never becomes Buy.
import { expect, test } from './fixtures.js'

const WORDS = ['Night', 'A Very Long Title For A Record That Goes On And On Without End', 'Two Words', 'The Middle Distance Between Two Harbours In Winter']
const NAMES = [['Nora Plume'], ['Nora Plume', 'Oskar Vell', 'The Quiet Harbour Ensemble', 'Someone Else'], ['Oskar Vell']]

const record = (i) => ({
  id: 9000 + i, sku: `LONG${i}`, title: `${WORDS[i % WORDS.length]} ${i}`, artists: NAMES[i % NAMES.length], labels: ['Quiet Harbour'], genres: ['meadow'], styles: [],
  state: 'buy', price: { amount_minor: 1000 + i, currency: 'EUR' }, format: '12"', image: null, has_audio: false, url: 'https://shop.invalid/',
})

for (const [width, height] of [[390, 664], [375, 553], [360, 640], [320, 568], [844, 390], [667, 331]]) {
  test(`${width}x${height}: twelve taps on Next are twelve records`, async ({ page, hasTouch }) => {
    await page.setViewportSize({ width, height })
    await page.route('**/api/shop/in-stock?*genre=meadow*', (route) => route.fulfill({
      json: { total: 14, items: Array.from({ length: 14 }, (_, i) => record(i)), next: null, stale: false },
    }))
    await page.goto('/?genre=meadow')
    const place = page.locator('[data-part="Stop"]')
    const title = place.locator('[data-part="RecordSheet"] h2')
    await expect(title).toContainText('0')
    // The sheet rises when the place opens: wait until Next stands still.
    const next = place.locator('[data-key="next"]')
    let before = null
    await expect.poll(async () => {
      const now = JSON.stringify(await next.boundingBox())
      const still = now === before
      before = now
      return still
    }).toBe(true)
    const box = await next.boundingBox()
    const at = [box.x + box.width / 2, box.y + box.height / 2]
    for (let i = 1; i <= 12; i += 1) {
      if (hasTouch) await page.touchscreen.tap(...at)
      else await page.mouse.click(...at)
      await expect(title, `after tap ${i}`).toHaveText(record(i).title)
    }
    await expect(page.locator('[data-part="RecordDock"]')).toBeVisible()
  })
}
