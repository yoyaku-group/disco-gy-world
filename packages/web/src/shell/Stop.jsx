// Owner: lot 1 (shell). An open place: header, sleeves side by side, sheet, dock.
// Builds the row: the records from useStopRecords, the tracks of our selection once
// `stop.sel` is set, the end card. Carries taps and swipes of the sleeves.
// Props: none. States: loading, list failed (Try again), record in front, track in
// front, end card, nothing in stock.
import { useEffect, useLayoutEffect, useRef } from 'react'
import useStore from '../stores/useStore'
import useShopStore from '../stores/useShopStore'
import usePlayerStore from '../stores/usePlayerStore'
import useDevice from '../hooks/useDevice'
import useStickyRoom from '../hooks/useStickyRoom'
import { city as findCity, nextPlaces, place as findPlace } from '../lib/mapData'
import { announce } from '../lib/announce'
import { langOf, t, useLanguage } from '../lib/words'
import RecordSleeve from '../shop/RecordSleeve'
import RecordSheet from '../shop/RecordSheet'
import RecordDock, { Say } from '../shop/RecordDock'
import Cover from '../shop/Cover'
import SelectionSleeve from '../player/SelectionSleeve'
import SelectionSheet from '../player/SelectionSheet'
import SelectionDock from '../player/SelectionDock'
import PlayButton from '../player/PlayButton'
import PlaceText from '../panels/PlaceText'
import ShareButton from '../panels/ShareButton'
import WhereNext from '../panels/WhereNext'
import Icon from './Icon'
import SiteLinks from './SiteLinks'
import StopNav from './StopNav'
import afterResize from '../lib/afterResize'
import stopLine from './stopLine'
import useHeldFocus from './useHeldFocus'
import useShopView from './useShopView'
import useStopRow from './useStopRow'

const SWIPE = 50
const NEAR_END = 4 // ask for the next page before the end card comes

/** What the next place is called, and how to go there, once past the last card. */
function onwardFrom(stop, counts) {
  const next = nextPlaces(stop, counts)[0]
  const name = next && (next.kind === 'city' ? findCity(next.id)?.name : findPlace(next.id)?.name)
  if (!name) return null
  return {
    name,
    // An excerpt still on its way counts as playing.
    open: () => useStore.getState().open(
      { kind: next.kind, id: next.id },
      { sound: ['playing', 'loading'].includes(usePlayerStore.getState().status) },
    ),
  }
}

/** A swipe steps; a tap on the sleeve beside steps too; a tap on the front one plays. */
function useSleeveGestures(track, index) {
  const from = useRef(null)
  const swiped = useRef(false)
  const { step } = useStore.getState()
  return {
    onPointerDown: (e) => {
      swiped.current = false
      from.current = { x: e.clientX, y: e.clientY }
    },
    onPointerCancel: () => { from.current = null },
    onPointerUp: (e) => {
      if (!from.current) return
      const dx = e.clientX - from.current.x
      const dy = e.clientY - from.current.y
      from.current = null
      if (Math.abs(dx) < 10) return
      swiped.current = true // whatever its length, a swipe is never a tap
      if (Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1)
    },
    onClick: (e) => {
      if (swiped.current || e.target.closest('button, a, iframe, input, label, [data-part="WhereNext"]')) return
      const front = track.current.children[index]?.getBoundingClientRect()
      if (!front) return
      if (e.clientX > front.right) step(1)
      else if (e.clientX < front.left) step(-1)
      else {
        const play = e.currentTarget.closest('[data-part="Stop"]').querySelector('[data-part="PlayButton"]')
        if (play && play.getAttribute('aria-disabled') !== 'true') play.click()
      }
    },
  }
}

export default function Stop() {
  useLanguage()
  const stop = useStore((s) => s.stop)
  const asked = useStore((s) => s.index)
  const sound = useStore((s) => s.sound)
  const map = useStore((s) => s.map)
  useStore((s) => s.cities)
  useStore((s) => s.details)
  const offers = useShopStore((s) => s.offers)
  const shop = useShopView()
  const { layout } = useDevice()
  const { status, records, total, more, retry } = useStopRow(stop)
  const tracks = stop.sel ? stop.tracks : []
  const loading = status === 'loading'

  const slots = loading ? [{ key: 'loading' }] : [
    ...records.map((record) => ({ key: record.sku, record })),
    ...tracks.map((track, i) => ({ key: `track-${i}`, track })),
    { key: 'end', end: true },
  ]
  const index = loading ? 0 : Math.min(asked, slots.length - 1)
  const { record, track, end } = slots[index]
  const row = useRef(null)
  const count = slots.length

  // The sleeves slide so that the one in front stands at the margin.
  useLayoutEffect(() => {
    const element = row.current
    const move = () => {
      const front = element.children[index]
      element.style.transform = front ? `translateX(${-front.offsetLeft}px)` : ''
    }
    move()
    if (!window.ResizeObserver) return
    return afterResize([element.parentElement], move)
  }, [index, count])
  const gestures = useSleeveGestures(row, index)

  useEffect(() => {
    if (status !== 'ok') return
    useStore.getState().setRow(records.map((r) => r.sku))
    // The opening asked for sound: the record in front plays, or the first with an excerpt.
    if (!useStore.getState().sound) return
    useStore.getState().soundDone()
    const front = records[useStore.getState().index]
    const first = front?.has_audio ? front : records.find((r) => r.has_audio)
    if (first) usePlayerStore.getState().play(first, 0, records)
  }, [status, records, sound])

  useEffect(() => {
    if (status === 'ok' && index >= records.length - NEAR_END) more()
  }, [status, index, records.length]) // eslint-disable-line react-hooks/exhaustive-deps

  // A screen reader hears which record came to the front; after Next into another place,
  // the focus stays on the button, so the place is said too.
  const said = useRef(null)
  const held = useHeldFocus()
  useStickyRoom(() => held.ref.current.querySelector('.dock'))
  useEffect(() => {
    const front = record ?? track
    const name = front && [front.title, record ? record.artists.join(', ') : track.artist].join(', ')
    if (held.arrived.current && !loading) {
      held.arrived.current = false
      announce([stop.title, name].filter(Boolean).join(', '))
    } else if (name && said.current && said.current !== name) announce(name)
    if (name) said.current = name
  }, [record, track, loading]) // eslint-disable-line react-hooks/exhaustive-deps

  const bare = stop.kind === 'genre' && !loading && !records.length && !tracks.length
  const line = stopLine({ stop, row: records, record, track, index, loading, total, shop, offers, map })
  const sharing = layout === 'computer'
  const many = records.length > 1 && (stop.kind === 'genre' || stop.kind === 'city')
  const dock = (
    <div className="dock">
      {record && <RecordDock record={record} />}
      {track && <SelectionDock track={track} />}
      {/* A place still loading has nothing to step to: Next goes on, as past the last card. */}
      <StopNav end={end || loading ? onwardFrom(stop, shop.counts) : undefined}>
        <PlayButton record={record} track={track} />
      </StopNav>
    </div>
  )
  const near = (i) => Math.abs(i - index) <= 2

  return (
    <section
      className="stop layer"
      data-part="Stop"
      data-covers={layout === 'computer' ? 'right' : undefined}
      ref={held.ref}
      onFocus={held.onFocus}
      onBlur={held.onBlur}
    >
      <header className="stop-head">
        <div data-covers={layout === 'portrait' ? 'left' : undefined}>
          <h1 tabIndex={-1}>{stop.title}</h1>
          <p className="soft stop-line">
            <span lang={line?.lang}>{line?.text}</span>
            {many && (
              <Say
                as="button"
                type="button"
                className="link"
                data-key="see-all"
                english="See all"
                onClick={() => useStore.getState().openPage({ name: 'place', id: stop.id })}
              />
            )}
          </p>
        </div>
        {sharing && (
          <span className="stop-tools">
            <ShareButton target={{ kind: stop.kind, id: stop.id, title: stop.title }} />
            <button type="button" className="tool close" aria-label="Close" onClick={useStore.getState().home}>
              <Icon name="close" />
            </button>
          </span>
        )}
      </header>

      <div className="stop-row" data-covers={layout === 'portrait' ? 'bottom' : undefined} {...gestures}>
        <div className="stop-track" ref={row}>
          {slots.map((slot, i) => (
            <div
              key={slot.key}
              className={`slot ${slot.record ? 'slot-record' : slot.track ? 'slot-track' : slot.end ? 'slot-end' : 'slot-loading'}`}
              data-front={i === index || undefined}
              inert={i !== index}
              aria-hidden={i !== index || undefined}
            >
              {slot.record && near(i) && <RecordSleeve record={slot.record} front={i === index} />}
              {slot.track && near(i) && <SelectionSleeve track={slot.track} front={i === index} />}
              {slot.end && near(i) && status === 'ok' && <WhereNext stop={stop} none={records.length === 0} />}
              {slot.end && status === 'failed' && (
                <p className="stop-failed" role="status">
                  <span lang={langOf('This list did not load.')}>{t('This list did not load.')}</span>
                  <button type="button" className="btn btn-outline" lang={langOf('Try again')} onClick={retry}>{t('Try again')}</button>
                </p>
              )}
              {slot.key === 'loading' && <Cover record={{ genres: stop.kind === 'genre' ? [stop.id] : [] }} />}
            </div>
          ))}
        </div>
      </div>

      {loading && <p className="stop-wait" role="status" aria-label={t('Loading')} lang={langOf('Loading')}><span /><span /></p>}
      {record && <RecordSheet record={record} stop={stop} dock={dock} />}
      {track && <SelectionSheet track={track} stop={stop} dock={dock} />}
      {/* Without its list the place has no words: the links stand on paper, not on the map. */}
      {status === 'failed' && !record && !track && !bare && <div className="sheet"><SiteLinks /></div>}
      {/* A genre without a record says what it is all the same, under the places to go. */}
      {bare && (
        <article className="sheet">
          <PlaceText stop={stop} genre={stop.id} brief />
          {status === 'failed' && <SiteLinks />}
          {dock}
        </article>
      )}
      {/* No sheet under the end card: the paper goes on to the dock. */}
      {status === 'ok' && !record && !track && !bare && <div className="stop-rest" data-covers={layout === 'portrait' ? 'bottom' : undefined} />}
      {!record && !track && !bare && dock}
    </section>
  )
}
