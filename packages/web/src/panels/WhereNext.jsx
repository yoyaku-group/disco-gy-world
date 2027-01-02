// The end card, "Where next?", and the place without stock.
// Props: stop, none (nothing in stock here). A row opens its place with sound;
// "Hear the selection" opens the first track that has a video.
import { useEffect, useState } from 'react'
import useStore, { isSiteName } from '../stores/useStore'
import useShopStore from '../stores/useShopStore'
import { city as findCity, nearest, nextPlaces, place } from '../lib/mapData'
import { shopApi } from '../lib/shopApi'
import SiteLinks from '../shell/SiteLinks'
import useShopView from '../shell/useShopView'
import { count, t, useLanguage } from '../lib/words'
import { useCounts, useData } from './data'
import { Dot, Failed, Icon, Loading, T } from './parts'
import { SHARED } from './walks'

const NONE = []
const RECORDS = ['artist', 'label', 'list']

/** The genres of the last record of an artist, a label or a list; null while asked. */
function useLastGenres(stop) {
  const sku = RECORDS.includes(stop.kind) ? stop.skus.at(-1) : undefined
  const [found, setFound] = useState({ sku: null, genres: NONE })
  useEffect(() => {
    if (!sku) return
    const given = new AbortController()
    shopApi.record(sku, { signal: given.signal })
      .then((r) => setFound({ sku, genres: r.outcome === 'answer' ? r.data.record.genres : NONE }))
      .catch(() => {})
    return () => given.abort()
  }, [sku])
  if (!sku) return NONE
  return found.sku === sku ? found.genres : null
}

/** The tracks "Hear the selection" would open, in the order the store stands them. */
function selectionOf(stop, details) {
  if (stop.tracks) return stop.tracks
  if (stop.kind === 'genre') return details?.genres[stop.id]?.records ?? NONE
  if (stop.kind === 'city') return (findCity(stop.id)?.genres ?? []).flatMap((slug) => details?.genres[slug]?.records ?? [])
  return NONE
}

export default function WhereNext({ stop, none = false }) {
  useLanguage()
  const counts = useCounts()
  const stock = useShopStore((s) => s.counts) // still orders the places when no number is shown
  const { off } = useShopView()
  const map = useData('map')
  const { data: details } = useData('details')
  const inCity = stop.kind === 'city'
  const cities = useData('cities', inCity)
  const walk = useStore((s) => s.walk)
  const from = useStore((s) => s.from)
  const lastGenres = useLastGenres(stop)

  const waiting = !map.data || (inCity && !cities.data) || lastGenres === null
  const failed = [map, ...(inCity ? [cities] : [])].find((d) => d.status === 'failed')
  if (failed) {
    return (
      <div className="where-next" data-part="WhereNext" data-stop={stop.id}>
        <h2>{t('Where next?')}</h2>
        <Failed onRetry={failed.retry} />
        <SiteLinks />
      </div>
    )
  }
  if (waiting) {
    return (
      <div className="where-next" data-part="WhereNext" data-stop={stop.id}>
        <h2>{t('Where next?')}</h2>
        <Loading />
        <SiteLinks />
      </div>
    )
  }

  const stopCity = inCity ? findCity(stop.id) : null
  const name = stopCity?.name ?? (stop.kind === 'genre' ? place(stop.id)?.name : null) ?? stop.title
  const places = nextPlaces({ ...stop, genres: lastGenres }, stock)

  const tracks = selectionOf(stop, details)
  const videos = tracks.filter((track) => track.video).length
  const hear = () => useStore.getState().hearSelection(tracks.findIndex((track) => track.video))
  const tracksLine = videos === 1 ? '1 track to hear' : '{n} tracks to hear'

  // "No stock" is only said when the shop has told what it holds. While purchase is off
  // nothing is said of stock: what there is here is the selection.
  const empty = none && (!!counts || (off && videos > 0)) && !stop.sel
  let closest = NONE
  if (empty) {
    const linked = inCity ? NONE : places.filter((row) => stock[row.id] > 0)
    const near = stop.kind === 'genre' || inCity
      ? nearest(stop, 3, stock).map((row) => ({ ...row, reason: row.reason || t('Nearby on the map') })) : NONE
    // First where the lines of a hill lead, as Next does: the hill beside it may be another music.
    closest = [...linked, ...near.filter(({ id }) => !linked.some((row) => row.id === id))].slice(0, 3)
  }

  const open = (row) => useStore.getState().open(
    { kind: row.kind, id: row.id }, { sound: true, walk: row.walk ?? null },
  )

  const placeRow = (row) => {
    const isCity = row.kind === 'city'
    const rowName = isCity ? findCity(row.id)?.name : place(row.id)?.name
    return (
      <li key={`${row.kind}:${row.id}`}>
        <button type="button" className="wn-row" onClick={() => open(row)}>
          {isCity
            ? <i className="dot dot-city" aria-hidden="true" />
            : <Dot slug={row.id} stocked={!!counts && counts[row.id] > 0} />}
          <b className="wn-name">{rowName ?? row.id}</b>
          {isCity && <em className="wn-side soft">{t('City')}</em>}
          {!isCity && counts && (
            <em className={counts[row.id] > 0 ? 'wn-side' : 'wn-side soft'}>
              {counts[row.id] > 0 ? <T k="{n} in stock" values={{ n: count(counts[row.id]) }} /> : <T k="Listening only" />}
            </em>
          )}
          <small className="wn-why">{row.reason}</small>
        </button>
      </li>
    )
  }

  const action = (key, icon, title, line, onClick) => (
    <li key={key}>
      <button type="button" className="wn-row wn-action" onClick={onClick}>
        <i className={`mark mark-${icon}`} aria-hidden="true" />
        <b className="wn-name">{title}</b>
        <small className="wn-why">{line}</small>
        <Icon name="next" />
      </button>
    </li>
  )

  const shops = stopCity && action(
    'shops', 'list', t('Record shops near {city}', { city: stopCity.name }), t('Addresses, from OpenStreetMap'),
    () => useStore.getState().openPage({ name: 'shops', id: stopCity.id }),
  )

  if (empty) {
    const heading = off ? <T k="Listening only" />
      : stop.kind === 'genre' ? <T k="No {genre} in stock today" values={{ genre: name }} />
        : inCity ? <T k="Nothing in stock today for the sounds of {city}" values={{ city: name }} />
          : stop.kind === 'artist' ? <T k="Nothing by {name} in stock today" values={{ name }} />
            : stop.kind === 'label' ? <T k="Nothing on {name} in stock today" values={{ name }} />
              : t('Where next?')
    return (
      <div className="where-next" data-part="WhereNext" data-stop={stop.id} data-none>
        <h2>{heading}</h2>
        {videos > 0 && (
          <div className="wn-hear">
            <button type="button" className="btn btn-dark" onClick={hear}>
              <Icon name="play" /><T k="Hear the selection" />
            </button>
            <p className="soft"><T k={tracksLine} values={{ n: count(videos) }} /></p>
          </div>
        )}
        {closest.length > 0 && <h3><T k="The closest places with records" /></h3>}
        <ul>{(closest.length ? closest : places.slice(0, 3)).map(placeRow)}</ul>
        {shops && <ul>{shops}</ul>}
        <SiteLinks />
      </div>
    )
  }

  const rows = inCity ? places.filter((row) => row.walk || row.kind === 'city').slice(0, 2) : places.slice(0, 3)
  const sounds = inCity ? places.filter((row) => !row.walk && row.kind === 'genre').slice(0, 2) : NONE

  const stay = []
  const inStock = stop.kind === 'genre' ? counts?.[stop.id] ?? 0 : 0
  if (inStock > stop.skus.length) {
    stay.push(action(
      'all', 'list',
      <T k="All {n} in {genre}" values={{ n: count(inStock), genre: name }} />,
      <T k="As a list, by date or price" />,
      () => useStore.getState().openPage({ name: 'place', id: stop.id }),
    ))
  }
  if (shops) stay.push(shops)
  if (videos > 0 && !stop.sel) {
    stay.push(action(
      'hear', 'disc', <T k="Hear the selection" />,
      <T k={tracksLine} values={{ n: count(videos) }} />, hear,
    ))
  }
  // A record that stands alone, as a link opens it, has no list to go back to.
  if (stop.kind === 'list' && stop.skus.length > 1) {
    stay.push(action(
      'back', 'list', t('Back to {name}', { name: isSiteName(from) ? t(from) : from }), t('{n} records', { n: count(stop.skus.length) }),
      () => useStore.getState().back(),
    ))
  }

  return (
    <div
      className="where-next" data-part="WhereNext" data-stop={stop.id}
      data-none={none || undefined} data-shared={walk?.id.startsWith(`${SHARED}:`) || undefined}
    >
      <h2>{t('Where next?')}</h2>
      <ul>{rows.map(placeRow)}</ul>
      {sounds.length > 0 && (
        <>
          <h3>{t('The sounds of {city}', { city: name })}</h3>
          <ul>{sounds.map(placeRow)}</ul>
        </>
      )}
      {stay.length > 0 && (
        <>
          <h3>{t('Or stay here')}</h3>
          <ul>{stay}</ul>
        </>
      )}
      <SiteLinks />
    </div>
  )
}
