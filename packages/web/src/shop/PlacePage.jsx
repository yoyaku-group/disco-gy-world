// "See all" of a genre or a city (page.id), then the selection
// (<SelectionRow>), then "About {name}".
// Props: page (page.q: the order). States: loading, list, failed, nothing in stock.
import { useEffect, useMemo } from 'react'
import useStore from '../stores/useStore'
import useShopStore from '../stores/useShopStore'
import { count, t, useLanguage } from '../lib/words'
import PlaceText from '../panels/PlaceText'
import SelectionRow from '../player/SelectionRow'
import { Failed, Loading } from './ListState'
import PriceLine from './PriceLine'
import { Say } from './RecordDock'
import RecordStrip from './RecordStrip'
import { isWhole, useList } from './records'
import Rows from './Rows'
import Seg from './Seg'

const ORDERS = [['new', 'Newest'], ['price_asc', 'Lowest price']]

/** Titles of our selection for these genres, to listen to. */
function Selection({ slugs, stop }) {
  const details = useStore((s) => s.details)
  const tracks = slugs.flatMap((slug) => details?.genres[slug]?.records ?? [])
  if (!tracks.length) return null
  return (
    <section className="selection">
      <Say as="h3" english="The selection, listening only" />
      <ul>
        {tracks.map((track, i) => <li key={`${track.discogsId}-${i}`}><SelectionRow track={track} stop={stop} /></li>)}
      </ul>
    </section>
  )
}

function Genre({ genre, page, stop, silent, priced }) {
  const off = useShopStore((s) => s.health === 'ok' && s.ready && s.mode === 'off')
  const sort = page.q === 'price_asc' && !off ? 'price_asc' : 'new'
  const list = useList({ genre: genre.slug, state: 'buy', sort })
  const later = useList({ genre: genre.slug, state: 'later', sort: 'new' })
  const family = useStore((s) => s.map?.families.find((f) => f.id === genre.family)?.name)
  const choose = (q) => useStore.getState().openPage({ name: 'place', id: page.id, q })
  return (
    <>
      <p className="sub">{[family, genre.period].filter(Boolean).join(', ')}</p>
      <Say as="button" className="link" english="Browse through time"
        onClick={() => useStore.getState().openPage({ name: 'browse', genre: genre.slug })} />
      {list.status === 'ok' && list.total === 0 && !silent && priced
        ? <Say as="p" className="after" english="No {genre} in stock today" values={{ genre: genre.name }} />
        : (
          <>
            <div className="list-head">
              {silent || !priced || list.status !== 'ok'
                ? <Say as="h3" english="Records" />
                : <Say as="h3" english="{n} in stock" values={{ n: count(list.total) }} />}
              {!off && <Seg value={sort} options={ORDERS} onChoose={choose} />}
            </div>
            {priced && <p><PriceLine /></p>}
            {list.status === 'loading' && <Loading />}
            {list.status === 'failed' && <Failed retry={list.retry} />}
            {list.status === 'ok' && <Rows list={list} />}
          </>
        )}
      {isWhole(list) && later.records.length > 0 && (
        <>
          <Say as="h3" english="To reserve or coming soon" />
          <Rows list={later} />
        </>
      )}
      {isWhole(list) && isWhole(later)
        ? (
          <>
            <Selection slugs={[genre.slug]} stop={stop} />
            <PlaceText stop={stop} genre={genre.slug} brief />
          </>
        )
        : <div className="list-waits" />}
    </>
  )
}

function City({ city, stop, silent, priced }) {
  const map = useStore((s) => s.map)
  const counts = useShopStore((s) => s.counts)
  const counted = useShopStore((s) => s.counted)
  const failed = useShopStore((s) => s.failed)
  const heard = counted !== null || failed
  const sounds = city.genres.map((slug) => map?.genres.find((g) => g.slug === slug)).filter(Boolean)
  const stocked = silent || !priced || !counted ? sounds : sounds.filter((g) => counts[g.slug] > 0)
  return (
    <>
      <p className="sub">{[city.country, city.period].filter(Boolean).join(', ')}</p>
      {priced && stocked.length > 0 && <p><PriceLine /></p>}
      {!heard && <Loading />}
      {heard && !stocked.length && (
        <Say as="p" className="after" english="Nothing in stock today for the sounds of {city}" values={{ city: city.name }} />
      )}
      {heard && stocked.map((genre) => (
        <section className="bin" key={genre.slug}>
          <div className="bin-head"><h3>{genre.name}</h3></div>
          <RecordStrip genre={genre.slug} line={false} />
        </section>
      ))}
      {heard && (
        <>
          <Selection slugs={city.genres} stop={stop} />
          <PlaceText stop={stop} genre={city.genres[0]} />
        </>
      )}
    </>
  )
}

export default function PlacePage({ page }) {
  useLanguage()
  const genre = useStore((s) => s.map?.genres.find((g) => g.slug === page.id))
  const city = useStore((s) => s.cities?.cities.find((c) => c.id === page.id))
  // The stop under this list, when it is this place: an artist may bear the name of a genre.
  const open = useStore((s) => (s.stop?.id === page.id && ['genre', 'city'].includes(s.stop.kind) ? s.stop : null))
  const silent = useShopStore((s) => s.health !== 'ok')
  const priced = useShopStore((s) => s.health === 'ok' && s.ready && s.mode !== 'off')

  useEffect(() => {
    const { loadMap, loadDetails, loadCities } = useStore.getState()
    loadMap()
    loadDetails()
    if (!genre) loadCities()
  }, [genre])

  const kind = genre ? 'genre' : 'city'
  const place = genre ?? city
  const stop = useMemo(
    () => open ?? (place ? { kind, id: page.id, title: place.name, skus: [] } : null),
    [open, place, kind, page.id],
  )
  return (
    <div className="place-list" data-part="PlacePage" data-place={page.id}>
      {!place && <p className="sr" role="status">{t('Loading')}</p>}
      {genre && <Genre genre={genre} page={page} stop={stop} silent={silent} priced={priced} />}
      {!genre && city && <City city={city} stop={stop} silent={silent} priced={priced} />}
    </div>
  )
}
