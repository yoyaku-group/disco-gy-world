// Owner: lot 3 (player). "Kept records": "On this device only"; states asked again.
// Props: page. States: empty, list, silent shop.
import { useEffect, useState } from 'react'
import usePlayerStore from '../stores/usePlayerStore'
import useShopStore from '../stores/useShopStore'
import PriceLine from '../shop/PriceLine'
import RecordRow from '../shop/RecordRow'
import KeepButton from './KeepButton'
import { shopApi } from '../lib/shopApi'
import { langOf, t, useLanguage } from '../lib/words'

const SILENT = 'No prices right now. They come back by themselves.'
const AT_ONCE = 4

/** What the shop says now of each kept record: { sku: record | 'gone' | 'silent' }. */
async function askAgain(kept, signal) {
  const answers = {}
  const waiting = [...kept]
  const one = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const answer = await shopApi.record(next.sku, { signal })
      answers[next.sku] = answer.outcome === 'answer' ? answer.data.record
        : answer.outcome === 'refused' ? 'gone' : 'silent'
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, one))
  // State and price as they are right now, not as the catalogue last read them.
  const found = Object.values(answers).filter((a) => typeof a === 'object')
  for (let i = 0; i < found.length; i += 20) {
    const live = await shopApi.live(found.slice(i, i + 20).map((r) => r.id), { signal })
    for (const record of found.slice(i, i + 20)) {
      const now = live.outcome === 'answer' && live.data.items.find((item) => item.id === record.id)
      answers[record.sku] = now ? { ...record, state: now.state, price: now.price }
        : { ...record, price: null }
    }
  }
  return answers
}

/** A record as this device remembers it: no price, no state. */
const remembered = (kept) => ({ labels: [], styles: [], genres: [], format: '', state: null, price: null, ...kept })

export default function KeptPage() {
  useLanguage()
  const kept = usePlayerStore((s) => s.kept)
  const health = useShopStore((s) => s.health)
  const [answers, setAnswers] = useState({})
  const skus = kept.map((k) => k.sku).join('\n')

  // Asked again on opening, when the list grows, and when the shop comes back.
  useEffect(() => {
    const given = new AbortController()
    askAgain(usePlayerStore.getState().kept, given.signal).then(setAnswers).catch(() => {})
    return () => given.abort()
  }, [skus, health])

  const rows = kept.map((k) => {
    const answer = answers[k.sku]
    return { kept: k, gone: answer === 'gone', record: typeof answer === 'object' ? answer : remembered(k) }
  })
  const list = rows.filter((r) => !r.gone).map((r) => r.record)
  const silent = health !== 'ok' || Object.values(answers).includes('silent')

  return (
    <div className="kept" data-part="KeptPage">
      <p className="soft page-sub" lang={langOf('On this device only')}>{t('On this device only')}</p>
      {!kept.length && (
        <p className="kept-empty" lang={langOf('Tap the heart on a record to keep it here.')}>
          {t('Tap the heart on a record to keep it here.')}
        </p>
      )}
      {!!kept.length && silent && <p role="status" lang={langOf(SILENT)}>{t(SILENT)}</p>}
      {!silent && list.some((r) => r.price) && <p><PriceLine /></p>}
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
