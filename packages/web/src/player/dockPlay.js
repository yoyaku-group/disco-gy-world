// The records whose play button stands in the dock of the open place, so that the
// strip does not double it, while the strip still appears whenever no dock shows one.
const held = new Map()
const listeners = new Set()

export function holdDock(sku) {
  held.set(sku, (held.get(sku) ?? 0) + 1)
  listeners.forEach((one) => one())
  return () => {
    const n = (held.get(sku) ?? 1) - 1
    if (n > 0) held.set(sku, n)
    else held.delete(sku)
    listeners.forEach((one) => one())
  }
}

export const dockHolds = (sku) => (held.get(sku) ?? 0) > 0

export function subscribeDock(listener) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
