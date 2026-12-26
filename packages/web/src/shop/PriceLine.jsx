// Owner: lot 2 (shop). "French VAT included. Delivery from €4.50 in France", with every price.
// Props: none. States: English, French.
import { langOf, linked, useLanguage } from '../lib/words'

const LINE = 'French VAT included. [Delivery from {delivery} in France]'

export default function PriceLine() {
  useLanguage()
  return (
    <span className="price-line soft" lang={langOf(LINE)} data-part="PriceLine">
      {linked(LINE).map(({ text, href }) => (href ? <a key={text} href={href}>{text}</a> : text))}
    </span>
  )
}
