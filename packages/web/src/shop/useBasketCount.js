// How many records one tap would send, as far as is known.
import useShopStore from '../stores/useShopStore'

export default function useBasketCount() {
  return useShopStore((s) => {
    if (s.health !== 'ok') return s.basket.length
    if (s.ready && s.mode === 'off') return 0
    // A record known to be gone does not count.
    return s.basket.filter((l) => !s.offers[l.sku] || s.offers[l.sku].state === 'buy').length
  })
}
