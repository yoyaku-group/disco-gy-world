// Owner: lot 2 (shop). The number beside "Basket": only what one tap would send.
// Props: none. States: nothing (empty basket, shop off), a number.
import useShopStore from '../stores/useShopStore'
import { t, useLanguage } from '../lib/words'

export default function BasketCount() {
  useLanguage()
  const n = useShopStore((s) => {
    if (s.health !== 'ok') return s.basket.length
    if (s.ready && s.mode === 'off') return 0
    // A record known to be gone does not count.
    return s.basket.filter((l) => !s.offers[l.sku] || s.offers[l.sku].state === 'buy').length
  })
  if (!n) return null
  const spoken = n === 1 ? t('Basket, 1 record') : t('Basket, {n} records', { n })
  return (
    <b className="count" data-part="BasketCount">
      <span aria-hidden="true">{n}</span>
      {/* The button already says "Basket". */}
      <span className="sr">{spoken.slice(spoken.indexOf(','))}</span>
    </b>
  )
}
