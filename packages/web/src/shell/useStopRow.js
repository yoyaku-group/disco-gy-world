// Owner: lot 1 (shell). The records of the open stop, with the one an address asked
// for in front when it is not among the first of its place.
import { useEffect, useState } from 'react'
import useStore from '../stores/useStore'
import { useStopRecords } from '../shop/records'
import { note } from '../lib/announce'
import { shopApi } from '../lib/shopApi'
import { t } from '../lib/words'

const NONE = []

export default function useStopRow(stop) {
  const { status, records, total, more, retry } = useStopRecords(stop)
  const sku = useStore((s) => s.sku)
  const [asked, setAsked] = useState(null) // { sku, record }
  const missing = status === 'ok' && !!sku && !stop.skus.includes(sku)
    && !records.some((r) => r.sku === sku) && asked?.sku !== sku

  useEffect(() => {
    if (!missing) return
    const given = new AbortController()
    shopApi.record(sku, { signal: given.signal }).then((found) => {
      if (given.signal.aborted) return
      if (found.outcome === 'refused') note(t('That record is no longer in the shop.'))
      setAsked({ sku, record: found.data?.record ?? null })
    }).catch(() => {})
    return () => given.abort()
  }, [missing, sku])

  const extra = asked?.record && !records.some((r) => r.sku === asked.sku) ? asked.record : null
  const ready = status === 'ok' && !missing
  return {
    status: ready ? 'ok' : status === 'failed' ? 'failed' : 'loading',
    records: ready ? (extra ? [extra, ...records] : records) : NONE,
    total, more, retry,
  }
}
