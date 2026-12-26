// Owner: lot 4 (views3d). Type and colours of what is drawn on the maps.
// Colours that are design tokens are read from styles/tokens.css, never copied here.

export const TYPE = {
  family: '"Space Grotesk", system-ui, sans-serif',
  name: 15, // weight 500, with stock 700
  small: 13, // a small genre without stock, when its name has no room at `name`
  region: 16, // family names, weight 700
  area: 17, // family names between the hills, in capitals; on a phone `areaSmall`
  areaSmall: 15,
  areaSpacing: 1.5,
  count: 14,
}

export const HALO = 'rgba(246, 249, 248, .96)'

export function readColours(element = document.documentElement) {
  const style = getComputedStyle(element)
  const read = (name, fallback) => style.getPropertyValue(name).trim() || fallback
  return {
    ink: read('--ink', '#15201E'),
    name: read('--name', '#33423F'),
    paper: read('--paper', '#FCFDFC'),
    air: read('--air', '#EEF2F0'),
    way: read('--way', '#C2321C'),
    wayInk: read('--way-ink', '#8E2210'),
    sea: read('--sea', '#CBD9DD'),
    land: read('--land', '#EFF1EA'),
    border: read('--border', '#B9C2B8'),
  }
}
