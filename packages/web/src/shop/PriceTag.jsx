// Owner: lot 2 (shop). The price of a record in a list, or its state in short words.
// Nothing while the shop is silent or off, or before it has answered.
import { amount, langOf, t, useLanguage } from '../lib/words'
import useView from './useView'

const TAGS = { sold_out: 'Sold out', reserve: 'Reserve', preorder: 'Pre-order', soon: 'Soon' }

export default function PriceTag({ record }) {
  useLanguage()
  const view = useView(record)
  if (view.kind === 'wait' || view.kind === 'silent' || view.kind === 'off') return null
  if (view.kind === 'buy') return <em className="tag">{amount(view.price)}</em>
  const english = TAGS[view.kind] ?? (view.reason === 'held' ? 'Held' : 'Not available')
  return <em className="tag tag-state" lang={langOf(english)}>{t(english)}</em>
}
