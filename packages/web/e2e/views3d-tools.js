// Owner: lot 4 (views3d). What the browser tests of the map share.
import { expect } from './fixtures.js'

export const SWITCH = { genres: 'Genres', earth: 'Cities', planet: 'Planet' }

export const overlay = (page) => page.locator('.world-overlay')

/** The scene of a view has its first picture on screen. */
export async function ready(page, view = 'genres') {
  await expect(page.locator(`.world-scene[data-view="${view}"][data-ready]`)).toBeVisible({ timeout: 60_000 })
}

/** What the map shows now: the names and sleeves, the places, the camera. */
export const places = (page) => overlay(page).evaluate((canvas) => canvas.places?.())

/** The camera has arrived, and a picture of it is on screen. */
export async function settled(page) {
  let before = ''
  await expect.poll(async () => {
    const now = await places(page)
    const same = !!now && !now.flying && JSON.stringify(now) === before
    before = JSON.stringify(now)
    return same
  }, { timeout: 45_000, intervals: [1200] }).toBe(true)
  return places(page)
}

/** A finger on a phone, the mouse on a computer. */
export async function press(page, hasTouch, x, y) {
  if (hasTouch) await page.touchscreen.tap(x, y)
  else await page.mouse.click(x, y)
}

/** The point of the window, if the map itself is what a finger would touch there. */
export const onMap = (page, x, y) => overlay(page).evaluate((canvas, at) => {
  const origin = canvas.getBoundingClientRect()
  const point = { x: origin.x + at.x, y: origin.y + at.y }
  return document.elementFromPoint(point.x, point.y) === canvas ? point : null
}, { x, y })

export const inside = (box, x, y) => x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h
