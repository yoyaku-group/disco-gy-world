import { test, expect, openSite } from './fixtures.js'

// What must be reachable with the mouse, from a small window to a large screen.

// Names of the visible buttons that something else lies on, at the point where a
// click lands. A trial click checks the same, but waits for new pictures of the
// 3D scene before each button, and there are forty of them.
const covered = page => page.locator('button, input').filter({ visible: true }).evaluateAll(controls => controls
  .filter((control) => {
    control.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const { x, y, width, height } = control.getBoundingClientRect()
    return !control.contains(document.elementFromPoint(x + width / 2, y + height / 2))
  })
  .map(control => control.getAttribute('aria-label') || control.innerText))

test.describe('Desktop screen', () => {
  for (const [view, path, lastToArrive] of [
    ['Genres', '/', 'Drift'],
    ['Earth', '/?view=earth', 'Arcs'],
    ['Planet', '/?view=planet', 'Explore'],
  ]) {
    test(`nothing covers the buttons of the ${view} view`, async ({ page }) => {
      await openSite(page, path)
      await expect(page.getByRole('button', { name: lastToArrive, exact: true })).toBeVisible()
      for (const width of [800, 1024, 1280, 1920]) {
        await page.setViewportSize({ width, height: 720 })
        await expect.poll(() => covered(page), `covered at ${width} px`).toEqual([])
      }
    })
  }
})
