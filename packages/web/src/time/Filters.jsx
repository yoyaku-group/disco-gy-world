// Narrows the records of a genre in a year: country, format, with sound, in stock.
// Props: left (narrow.js), sound, stock, onChange({ country | format | sound | stock }), children (at the end of the line).
import { count, t, useLanguage } from '../lib/words'
import { countryName } from './countries'

const FORMATS = { vinyl: 'Vinyl', shellac: '78 rpm', cd: 'CD', cassette: 'Cassette', file: 'Digital file', other: 'Other formats' }

function Choice({ label, every, value, options, name, onChange }) {
  if (options.length < 2 && !value) return null
  return (
    <select aria-label={label} value={value} data-on={value ? '' : undefined} onChange={(e) => onChange(e.target.value)}>
      <option value="">{every}</option>
      {options.map(([key, n]) => <option key={key} value={key}>{`${name(key)} (${count(n)})`}</option>)}
    </select>
  )
}

export default function Filters({ left, sound, stock, onChange, children }) {
  const [lang] = useLanguage()
  return (
    <div className="filters" role="group" aria-label={t('Filters')}>
      <Choice label={t('Country')} every={t('Every country')} value={left.country} options={left.countries} name={(key) => countryName(key, lang)} onChange={(country) => onChange({ country })} />
      <Choice label={t('Format')} every={t('Every format')} value={left.format} options={left.formats} name={(key) => t(FORMATS[key])} onChange={(format) => onChange({ format })} />
      <label><input type="checkbox" checked={sound} onChange={(e) => onChange({ sound: e.target.checked })} />{t('With sound only')}</label>
      {(left.available > 0 || stock) && <label><input type="checkbox" checked={stock} onChange={(e) => onChange({ stock: e.target.checked })} />{t('In stock')} {left.available > 0 && <small>{count(left.available)}</small>}</label>}
      {children}
    </div>
  )
}
