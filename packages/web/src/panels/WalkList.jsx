// The walks in the Menu: "{n} stops, {n} with records in stock", and the visitor's own.
// Props: none. States: loading, failed, list, own walk.
import useStore from '../stores/useStore'
import { count, t, useLanguage } from '../lib/words'
import { useCounts, useData } from './data'
import { Failed, Loading, T } from './parts'
import { MINE } from './walks'

export default function WalkList() {
  useLanguage()
  const counts = useCounts()
  const details = useData('details')
  const trail = useStore((s) => s.trail)
  const heard = useStore((s) => s.heard)
  const places = new Set(trail.map((s) => `${s.kind}:${s.id}`)).size
  const openPage = (id) => useStore.getState().openPage({ name: 'walk', id })
  const walks = details.data?.walks ?? []

  if (details.data && !walks.length && !places) return <div data-part="WalkList" />
  return (
    <div className="walk-list" data-part="WalkList">
      <h2>{t('Walks')}</h2>
      {details.status === 'loading' && <Loading rows={3} />}
      {details.status === 'failed' && <Failed onRetry={details.retry} />}
      <ul>
        {places > 0 && (
          <li>
            <button type="button" onClick={() => openPage(MINE)}>
              <b>{t('Your walk')}</b>
              <small>
                {t(places === 1 ? '1 place' : '{n} places', { n: count(places) })}, {t(heard.length === 1 ? '1 record heard.' : '{n} records heard.', { n: count(heard.length) })}
              </small>
            </button>
          </li>
        )}
        {walks.map((walk) => {
          const n = walk.stops.length
          const stocked = counts && walk.stops.filter((s) => counts[s.genre] > 0).length
          return (
            <li key={walk.id}>
              <button type="button" onClick={() => openPage(walk.id)}>
                <b>{walk.title}</b>
                {walk.text && <span>{walk.text}</span>}
                <small>
                  {counts
                    ? <T k="{n} stops, {i} with records in stock" values={{ n, i: stocked }} />
                    : <T k="{n} stops" values={{ n }} />}
                </small>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
