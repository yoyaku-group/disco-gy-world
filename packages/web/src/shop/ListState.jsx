// A list while it loads, and when it did not.
import { t, useLanguage } from '../lib/words'

export function GreyRows({ rows }) {
  return (
    <ul className="grey-rows" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => <li key={i}><i /><span><b /><b /></span></li>)}
    </ul>
  )
}

export function Loading({ rows = 5 }) {
  useLanguage()
  return (
    <>
      <p className="sr" role="status">{t('Loading')}</p>
      <GreyRows rows={rows} />
    </>
  )
}

export function Failed({ retry, text = 'This list did not load.' }) {
  useLanguage()
  return (
    <div className="list-failed" role="alert">
      <p>{t(text)}</p>
      <button type="button" className="btn btn-outline" onClick={retry}>{t('Try again')}</button>
    </div>
  )
}
