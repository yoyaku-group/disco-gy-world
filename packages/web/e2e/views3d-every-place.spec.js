// Owner: lot 4 (views3d). Every city and every territory of the map, opened by its address
// as a shared link would, without an error.
import { readFileSync } from 'node:fs'
import { expect, test } from './fixtures.js'
import { places, ready } from './views3d-tools.js'

const data = (name) => JSON.parse(readFileSync(new URL(`../../pipeline/tests/fixtures/world_map/expected/${name}.json`, import.meta.url)))
const MAP = data('map')
const CITIES = data('cities').cities

test.use({ trace: 'off' })
test.setTimeout(420_000)

async function open(page, view, key, id, name) {
  await page.goto(`/?view=${view}&${key}=${encodeURIComponent(id)}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
  await ready(page, view)
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
})

test('every city opens without an error', async ({ page }) => {
  for (const city of CITIES) {
    await open(page, 'earth', 'city', city.id, city.name)
    // The camera stands over the city that was asked for.
    await expect.poll(async () => (await places(page)).camera.lat).toBeCloseTo(city.lat, 3)
  }
})

for (const half of [0, 1]) {
  test(`every territory opens without an error, half ${half + 1}`, async ({ page }) => {
    for (const genre of MAP.genres.filter((g, i) => i % 2 === half)) {
      await open(page, 'planet', 'genre', genre.slug, genre.name)
    }
  })
}
