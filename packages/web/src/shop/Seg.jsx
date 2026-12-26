// Owner: lot 2 (shop). The way a list is sorted: one button pressed among a few.
import { langOf, t, useLanguage } from '../lib/words'

export default function Seg({ value, options, onChoose }) {
  useLanguage()
  return (
    <div className="seg" role="group" aria-label={t('Order')}>
      {options.map(([key, english]) => (
        <button type="button" key={key} aria-pressed={value === key} lang={langOf(english)} onClick={() => onChoose(key)}>
          {t(english)}
        </button>
      ))}
    </div>
  )
}
