// The number beside "Basket": only what one tap would send.
// Props: none. States: nothing (empty basket, shop off), a number.
import { t, useLanguage } from '../lib/words'
import useBasketCount from './useBasketCount'

export default function BasketCount() {
  useLanguage()
  const n = useBasketCount()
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
