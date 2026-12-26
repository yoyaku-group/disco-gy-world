// Owner: lot 4 (views3d). DESIGN.md section 6: the colour of a hill from its family's hue.
// Colours are [red, green, blue] from 0 to 1, as the screen shows them.

export const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
export const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)
export const css = (c, alpha = 1) => `rgba(${c.map((v) => Math.round(v * 255)).join(',')},${alpha})`

function fromHsl(h, s, l) {
  const k = (n) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  return [0, 8, 4].map((n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))
}

/** Base colour of the hills of a family. */
export const hillColour = (hue) => fromHsl(hue, 0.38, 0.68)

/** A hill without a record to sell is paler. */
export const paleColour = (colour) => mix(colour, rgb('#E5EBE8'), 0.5)

/** The name of a family over its hills: its hue, dark enough to read (4.5:1). */
export const regionColour = (hue) => mix(hillColour(hue), rgb('#15201E'), 0.56)

/** The label of the record in a plain sleeve, and the hole on a hill. */
export const labelColour = (hue) => mix(hillColour(hue), rgb('#283634'), 0.12)
