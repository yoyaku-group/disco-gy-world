// "Record shops near {City}" (page.id): GET /api/shops?lat&lng&radius=15&limit=100,
// the open map of OpenStreetMap. Its credit stays on screen at every scroll position.
// Props: page. States: loading, list, none, failed, offline, unknown city.
import { useCallback, useEffect, useRef, useState } from 'react'
import useStickyRoom from '../hooks/useStickyRoom'
import { city as findCity } from '../lib/mapData'
import { count, useLanguage } from '../lib/words'
import patientFetch from '../lib/patientFetch'
import { LIMIT, useData, useRetryOnline } from './data'
import { Failed, Loading } from './parts'
import { website } from './links'

const RADIUS = 15
const MOST = 100

function useShops(city) {
  const [tries, setTries] = useState(0)
  const [state, setState] = useState({ key: '' })
  const key = city ? `${city.id}|${tries}` : ''
  const retry = useCallback(() => setTries((n) => n + 1), [])

  useEffect(() => {
    if (!key) return
    const given = new AbortController()
    let gone = false
    const timer = setTimeout(() => given.abort(), LIMIT)
    patientFetch(`/api/shops?lat=${city.lat}&lng=${city.lng}&radius=${RADIUS}&limit=${MOST}`, { signal: given.signal })
      .then((r) => { if (!r.ok) throw new Error(`shops: ${r.status}`); return r.json() })
      .then(({ shops, total }) => { if (!gone) setState({ key, status: 'ok', shops, total }) })
      .catch(() => { if (!gone) setState({ key, status: 'failed' }) })
      .finally(() => clearTimeout(timer))
    return () => { gone = true; clearTimeout(timer); given.abort() }
    // `key` says when another city, or another try, is asked.
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  const current = state.key === key ? state : { status: 'loading' }
  useRetryOnline(current.status === 'failed', retry)
  return { ...current, retry }
}

function Shop({ shop }) {
  const url = website(shop.website)
  const lines = (
    <span>
      <b>{shop.name}</b>
      {(shop.address || shop.city) && <small>{shop.address || shop.city}</small>}
      {shop.opening_hours && <small>{shop.opening_hours}</small>}
    </span>
  )
  return (
    <li>
      {url
        ? <a href={url} target="_blank" rel="noopener noreferrer">{lines}<em>Website</em></a>
        : <p>{lines}</p>}
    </li>
  )
}

export default function RecordShopsPage({ page }) {
  useLanguage()
  const cities = useData('cities')
  const city = cities.data ? findCity(page.id) : null
  const shops = useShops(city)
  const credit = useRef(null)
  useStickyRoom(() => credit.current, true)
  const status = cities.status === 'failed' ? 'failed' : cities.data && !city ? 'unknown' : shops.status ?? 'loading'
  const retry = cities.status === 'failed' ? cities.retry : shops.retry
  const offline = status === 'failed' && navigator.onLine === false

  return (
    <div className="record-shops" data-part="RecordShopsPage" data-city={page.id}>
      {status === 'ok' && shops.total > 0 && (
        <p className="soft">{count(shops.total)} on OpenStreetMap, closest first. Check the hours before you go.</p>
      )}
      <p className="osm" ref={credit}>
        <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>
      </p>
      {status === 'loading' && <Loading rows={6} />}
      {offline && <p>You are offline.</p>}
      {status === 'failed' && <Failed onRetry={retry} />}
      {status === 'unknown' && <p role="status">This city is not on the map.</p>}
      {status === 'ok' && shops.total === 0 && (
        <p role="status">OpenStreetMap shows no record shop within {RADIUS} km of {city.name}.</p>
      )}
      {status === 'ok' && (
        <>
          <ul>{shops.shops.map((shop) => <Shop key={shop.id} shop={shop} />)}</ul>
          {shops.total > shops.shops.length && (
            <p className="soft">The closest {count(shops.shops.length)} are listed.</p>
          )}
        </>
      )}
    </div>
  )
}
