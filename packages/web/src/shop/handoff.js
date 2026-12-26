// Owner: lot 2 (shop). Leaving for yoyaku.io with what the live check allowed.

/** `handoff` is the address given by /api/shop/live; the key opens a preview. */
export function handoffUrl(handoff, ids, key = null) {
  return `${handoff}${ids.map(Number).join(',')}${key ? `&world_key=${encodeURIComponent(key)}` : ''}`
}
