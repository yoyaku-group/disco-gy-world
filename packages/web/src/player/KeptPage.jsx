// "Kept records": "On this device only"; states asked again.
// Props: page. States: empty, list, silent shop.
import { useEffect, useState } from 'react'
import usePlayerStore from '../stores/usePlayerStore'
import useShopStore, { watch } from '../stores/useShopStore'
import PriceLine from '../shop/PriceLine'
import RecordRow from '../shop/RecordRow'
import { seen } from '../shop/seen'
import KeepButton from './KeepButton'
import { shopApi } from '../lib/shopApi'
import { langOf, t, useLanguage } from '../lib/words'

const SILENT = 'No prices right now. They come back by themselves.'
const AT_ONCE = 4

/** What the shop knows of each kept record: { sku: record | 'gone' }. Nothing for one it did not say. */
async function askAgain(kept, signal) {
  const answers = {}
  const waiting = [...kept]
  const one = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const answer = await shopApi.record(next.sku, { signal })
      if (answer.outcome === 'refused') answers[next.sku] = 'gone'
      else if (answer.outcome === 'answer' && answer.data.record) {
        seen([answer.data.record])
        answers[next.sku] = answer.data.record
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, one))
  return answers
}

/** A record as this device remembers it. Its state and price only come from the shop, live. */
const remembered = (kept, known) => ({ labels: [], styles: [], genres: [], format: '', ...kept, ...known, state: null, price: null })

export default function KeptPage() {
  useLanguage()
  const kept = usePlayerStore((s) => s.kept)
  const epoch = useShopStore((s) => s.epoch)
  const silent = useShopStore((s) => s.health !== 'ok')
  const priced = useShopStore((s) => s.health === 'ok' && s.ready && s.mode !== 'off' && kept.some((k) => s.offers[k.sku]?.price))
  const [answers, setAnswers] = useState({})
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
    askAgain(now, given.signal).then((found) => setAnswers((before) => ({ ...before, ...found }))).catch(() => {})
    return () => { over(); given.abort() }
  }, [skus, epoch])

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
