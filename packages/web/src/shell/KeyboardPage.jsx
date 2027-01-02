// The list of keys, and "Use these keys" (world-keys).
// Props: page. States: single letters on or off.
import { useState } from 'react'
import { keysOn, setKeys } from './useKeys'
import { t, useLanguage } from '../lib/words'

const KEYS = [
  ['/', 'Search'], ['1  2  3', 'Genres, Cities, Planet'], ['Arrows', 'On the map: move. On a record: previous, next'],
  ['+  −', 'Zoom'], ['Enter', 'Open the place in the middle of the map'], ['Space', 'Play or pause'],
  ['R', 'Take me anywhere'], ['Esc', 'Back'], ['?', 'This list'],
]

export default function KeyboardPage() {
  useLanguage()
  const [on, setOn] = useState(keysOn)
  const change = (event) => {
    setKeys(event.target.checked)
    setOn(event.target.checked)
  }
  return (
    <div data-part="KeyboardPage">
      <label className="row">
        <input type="checkbox" checked={on} onChange={change} />
        <span>{t('Use these keys')}</span>
      </label>
      <dl className="keys">
        {KEYS.map(([key, does]) => <div key={key}><dt>{t(key)}</dt><dd>{t(does)}</dd></div>)}
      </dl>
    </div>
  )
}
