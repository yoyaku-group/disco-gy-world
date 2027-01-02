// A walk (page.id), the visitor's own (id "mine") or a shared one (id "path", page.q
// holds the code of /#path=). "Start this walk" opens a stop with sound.
// Props: page. States: loading, failed, unknown, empty (own walk), stops.
import useStore from '../stores/useStore'
import { city as findCity, place } from '../lib/mapData'
import { count, t, useLanguage } from '../lib/words'
import { useCounts, useData } from './data'
import { Failed, Icon, Loading, T } from './parts'
import ShareButton from './ShareButton'
import { MINE, needsCities, resolveWalk, startIndex, stockOf } from './walks'

const places = (n) => t(n === 1 ? '1 place' : '{n} places', { n: count(n) })

export default function WalkPage({ page }) {
  useLanguage()
  const counts = useCounts()
  const trail = useStore((s) => s.trail)
  const heard = useStore((s) => s.heard)
  const map = useData('map')
  const details = useData('details', page.id !== MINE)
  const wantsCities = needsCities(page, trail)
  const cities = useData('cities', wantsCities)
  const walk = resolveWalk(page, { details: details.data, map: map.data, cities: cities.data, trail })
  const failed = [map, ...(page.id !== MINE ? [details] : []), ...(wantsCities ? [cities] : [])]
    .find((d) => d.status === 'failed')

  const frame = (children) => (
    <div className="walk-page" data-part="WalkPage" data-walk={page.id}>{children}</div>
  )
  if (walk === undefined) return frame(failed ? <Failed onRetry={failed.retry} /> : <Loading rows={4} />)
  if (walk === null) {
    return frame(
      <>
        <p role="status">{t('This walk could not be read.')}</p>
        <button type="button" className="btn btn-outline" onClick={() => useStore.getState().home()}>{t('Map')}</button>
      </>,
    )
  }

  const title = walk.mine ? t('Your walk') : walk.shared ? t('A shared walk') : walk.title
  const text = walk.mine ? `${places(walk.stops.length)}, ${t(heard.length === 1 ? '1 record heard.' : '{n} records heard.', { n: count(heard.length) })}`
    : walk.shared ? places(walk.stops.length) : walk.text

  // A row is a list: the place opens silent. Only the button with a triangle asks for sound.
  const open = (i, sound) => {
    const { kind, id } = walk.stops[i]
    useStore.getState().open({ kind, id }, { sound, walk: walk.mine ? null : { id: walk.id, i } })
  }

  return frame(
    <>
      {walk.mine && !walk.stops.length
        ? <p className="soft">{t('Tap a place on the map. Your walk keeps it here.')}</p>
        : <p className="soft">{text}</p>}
      <div className="walk-acts">
        {!walk.mine && walk.stops.length > 0 && (
          <button type="button" className="btn btn-dark" onClick={() => open(startIndex(walk, counts, cities.data), true)}>
            <Icon name="play" />{t('Start this walk')}
          </button>
        )}
        {walk.stops.length > 0
          ? <ShareButton target={{ kind: 'walk', id: walk.id, title }} />
          : <button type="button" className="btn btn-dark" onClick={() => useStore.getState().home()}>{t('Map')}</button>}
      </div>
      <ol className="walk-stops">
        {walk.stops.map((stop, i) => {
          const found = stop.kind === 'city' ? findCity(stop.id) : place(stop.id)
          const stock = counts && stockOf(stop, counts, cities.data)
          return (
            <li key={`${stop.kind}:${stop.id}`}>
              <button type="button" onClick={() => open(i, false)}>
                <span className="walk-n">{i + 1}</span>
                <b className="walk-name">{found?.name ?? stop.id}</b>
                {stop.kind === 'city' && <em className="soft">{t('City')}</em>}
                {stop.kind !== 'city' && counts && (
                  <em className={stock > 0 ? undefined : 'soft'}>
                    {stock > 0 ? <T k="{n} in stock" values={{ n: count(stock) }} /> : <T k="Listening only" />}
                  </em>
                )}
                {stop.note && <small className="walk-why">{stop.note}</small>}
              </button>
            </li>
          )
        })}
      </ol>
    </>,
  )
}
