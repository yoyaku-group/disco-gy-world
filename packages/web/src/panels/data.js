// What the panels read, with their loading and failed states.
import { useCallback, useEffect, useState } from 'react'
import useStore from '../stores/useStore'
import useShopStore from '../stores/useShopStore'

export const LIMIT = 6000

/**
 * A data file kept by the store: key 'map', 'details' or 'cities'.
 * { data, status: 'loading'|'ok'|'failed', retry() }. Failed after an error or 6 s;
 * what arrives later is still shown.
 */
export function useData(key, wanted = true) {
  const data = useStore((s) => s[key])
  const [tries, setTries] = useState(0)
  const [failedTry, setFailedTry] = useState(-1)
  const retry = useCallback(() => setTries((n) => n + 1), [])
  const failed = !data && failedTry === tries

  useEffect(() => {
    if (data || !wanted) return
    const { loadMap, loadDetails, loadCities } = useStore.getState()
    let gone = false
    const fail = () => { if (!gone) setFailedTry(tries) }
    const timer = setTimeout(fail, LIMIT)
    const load = { map: loadMap, details: loadDetails, cities: loadCities }[key]
    load().then((found) => { if (!found) fail() })
    return () => { gone = true; clearTimeout(timer) }
  }, [data, key, tries, wanted])

  useRetryOnline(failed, retry)
  return { data, status: data ? 'ok' : failed ? 'failed' : 'loading', retry }
}

/** Try again by itself when the network comes back. */
export function useRetryOnline(failed, retry) {
  useEffect(() => {
    if (!failed) return
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [failed, retry])
}

/**
 * The counts of records that can be bought now, or null when the site must show no
 * number: purchase off, shop silent or out of date, or not heard from yet.
 */
export function useCounts() {
  const counts = useShopStore((s) => s.counts)
  const shown = useShopStore((s) => s.mode !== 'off' && s.health === 'ok' && s.total !== null && s.counted !== false)
  return shown ? counts : null
}
