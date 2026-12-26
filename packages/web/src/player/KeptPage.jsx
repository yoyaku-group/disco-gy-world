// "Kept records": "On this device only"; states asked again.
// Props: page. States: empty, list, silent shop.
import { useEffect, useState } from 'react'
import usePlayerStore from '../stores/usePlayerStore'
import useShopStore, { watch } from '../stores/useShopStore'
import PriceLine from '../shop/PriceLine'
import RecordRow from '../shop/RecordRow'
import { askRecords } from '../shop/records'
import KeepButton from './KeepButton'
import { langOf, t, useLanguage } from '../lib/words'

const SILENT = 'No prices right now. They come back by themselves.'
const AGAIN = 10_000 // ms, when the shop did not say what became of these records

/** A record as this device remembers it. Its state and price only come from the shop, live. */
const remembered = (kept, known) => ({ labels: [], styles: [], genres: [], format: '', ...kept, ...known, state: null, price: null })

export default function KeptPage() {
  useLanguage()
  const kept = usePlayerStore((s) => s.kept)
  const epoch = useShopStore((s) => s.epoch)
  const unknown = useShopStore((s) => s.health !== 'ok')
  const priced = useShopStore((s) => s.health === 'ok' && s.ready && s.mode !== 'off' && kept.some((k) => s.offers[k.sku]?.price))
  const [answers, setAnswers] = useState({}) // { sku: record | 'gone' }
  const [failed, setFailed] = useState(0)
  const skus = kept.map((k) => k.sku).join('\n')

  // Asked again on opening, when the list grows, and when the shop comes back: the
  // shop store asks by itself after a silence, for the records on screen.
  useEffect(() => {
    const now = usePlayerStore.getState().kept
    if (!now.length) return
    const given = new AbortController()
    const ids = now.map((k) => k.id).filter(Number.isInteger)
    const over = watch(ids)
    useShopStore.getState().check(ids)
    let timer
    askRecords(now.map((k) => k.sku), given.signal).then((found) => {
      setAnswers(Object.fromEntries(now.map((k) => [k.sku, found.get(k.sku) ?? 'gone'])))
      setFailed(0)
    }).catch(() => {
      if (!given.signal.aborted) timer = setTimeout(() => setFailed((n) => n + 1), AGAIN)
    })
    return () => { over(); given.abort(); clearTimeout(timer) }
  }, [skus, epoch, failed])

  const silent = unknown || failed > 0
  const rows = kept.map((k) => {
    const answer = answers[k.sku]
    return { kept: k, gone: answer === 'gone', record: remembered(k, answer === 'gone' ? null : answer) }
  })
  const list = rows.filter((r) => !r.gone).map((r) => r.record)

  return (
    <div className="kept" data-part="KeptPage">
      <p className="soft page-sub" lang={langOf('On this device only')}>{t('On this device only')}</p>
      {!kept.length && (
        <p className="kept-empty" lang={langOf('Tap the heart on a record to keep it here.')}>
          {t('Tap the heart on a record to keep it here.')}
        </p>
      )}
      {!!kept.length && silent && <p role="status" lang={langOf(SILENT)}>{t(SILENT)}</p>}
      {priced && <p><PriceLine /></p>}
      <ul>
        {rows.map(({ kept: k, gone, record }) => (
          <li key={k.sku} data-sku={k.sku}>
            {gone ? (
              <div className="kept-gone">
                <span>
                  <b>{k.title}</b>
                  <span>{k.artists?.join(', ')}</span>
                  <small className="soft" lang={langOf('Not available')}>{t('Not available')}</small>
                </span>
                <KeepButton record={k} />
              </div>
            ) : <RecordRow record={record} list={list} />}
          </li>
        ))}
      </ul>
    </div>
  )
}
