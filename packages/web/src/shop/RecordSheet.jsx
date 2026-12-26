// The record in front, in the order of the page.
// Props: record, stop, dock (element, placed after the track line). The sheet and its dock
// stay from one record to the next; what is said of the record is drawn anew, by its key.
// States: buy and every other purchase state; on a walk; no genres ("On the map").
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import useStore from '../stores/useStore'
import useShopStore, { watch } from '../stores/useShopStore'
import { pulse } from '../lib/pulse'
import afterResize from '../lib/afterResize'
import { DELIVERY, amount, t, useLanguage } from '../lib/words'
import KeepButton from '../player/KeepButton'
import TrackLine from '../player/TrackLine'
import TrackList from '../player/TrackList'
import WalkNote from '../panels/WalkNote'
import PlaceText from '../panels/PlaceText'
import ShareButton from '../panels/ShareButton'
import SiteLinks from '../shell/SiteLinks'
import { Out } from './icons'
import { shopPage } from './offer'
import PriceLine from './PriceLine'
import { Say } from './RecordDock'
import RecordStrip from './RecordStrip'
import { seen } from './seen'
import useView from './useView'

/** Price and state are read again when the sheet opens, and while it is on screen. */
function useLiveCheck(record) {
  useEffect(() => {
    seen([record])
    pulse('record_open')
    const over = watch([record.id])
    useShopStore.getState().check([record.id])
    return over
  }, [record.sku]) // eslint-disable-line react-hooks/exhaustive-deps
}

const SMALLEST = 104 // px: the sleeve gives way to a long title as far as this

/**
 * The dock sticks to the bottom only where the whole title and the artist line stand
 * above it: under a long title the sleeve is smaller, so that Next stays where it is
 * from one record to the next. Where even that is not enough the dock stands in the page.
 */
function useDockRoom(sheet) {
  const [tall, setTall] = useState(false)
  useLayoutEffect(() => {
    const root = sheet.current
    const dock = root.querySelector(':scope > .dock')
    const scroller = root.closest('.layer')
    if (!dock || !scroller) return
    const row = scroller.querySelector('.stop-row')
    const measure = () => {
      const by = root.querySelector(':scope > .by')
      if (!by || !scroller.clientHeight) return
      scroller.style.removeProperty('--sleeve')
      // Where it is laid out, not where it is drawn: the sheet rises into view when it
      // opens, and a box still moving would read lower than it stands.
      const top = root.offsetTop - (root.offsetParent === scroller ? 0 : scroller.offsetTop)
      const low = top + root.scrollTop + by.getBoundingClientRect().bottom - root.getBoundingClientRect().top
      const over = Math.ceil(low - (scroller.clientHeight - dock.offsetHeight))
      const sleeve = scroller.querySelector('[data-front] .sleeve')?.offsetWidth ?? 0
      const above = !!row && row.offsetTop + row.offsetHeight <= root.offsetTop + 16 // not beside, as on a phone held sideways
      const gives = over > 0 && above && sleeve - over >= SMALLEST
      if (gives) scroller.style.setProperty('--sleeve', `${sleeve - over}px`)
      setTall(over > 0 && !gives)
    }
    measure()
    window.addEventListener('resize', measure)
    const unwatch = typeof ResizeObserver === 'undefined' ? null : afterResize([dock, scroller], measure)
    return () => {
      window.removeEventListener('resize', measure)
      unwatch?.()
      scroller.style.removeProperty('--sleeve')
    }
  })
  return tall
}

const isVarious = (artists) => !artists.length || artists[0] === 'Various Artists'

export default function RecordSheet({ record, stop, dock }) {
  const [lang] = useLanguage()
  const view = useView(record)
  const sheet = useRef(null)
  const tall = useDockRoom(sheet)
  useLiveCheck(record)
  const genre = stop.kind === 'genre' && record.genres.includes(stop.id) ? stop.id : record.genres[0]
  const genreName = useStore((s) => s.map?.genres.find((g) => g.slug === genre)?.name ?? genre)
  const notice = useShopStore((s) => s.notice)

  // A notice about a purchase is brought into view when the dock stands in the page.
  useEffect(() => {
    if (tall && notice) sheet.current.querySelector(':scope > .dock')?.scrollIntoView({ block: 'nearest' })
  }, [tall, notice])

  const who = (kind, id) => () => useStore.getState().open({ kind, id, title: id }, { push: true })
  const later = view.kind === 'reserve' || view.kind === 'preorder'
  const priced = !!view.price && (view.kind === 'buy' || later)
  const sold = view.kind !== 'buy' && view.kind !== 'wait' && view.kind !== 'silent' && view.kind !== 'off'
  const styles = record.styles ?? []
  const meta = [record.sku, record.format, styles.slice(0, 3).join(', ')].filter(Boolean).join(' · ')

  return (
    <article className={tall ? 'sheet tall' : 'sheet'} data-part="RecordSheet" ref={sheet}>
      <Fragment key={`head ${record.sku}`}>
        <div className="sheet-head">
          <h2>{record.title}</h2>
          <KeepButton record={record} />
        </div>
        <p className="by">
          {isVarious(record.artists)
            ? <span>Various artists</span>
            : record.artists.slice(0, 2).map((name) => (
              <button type="button" key={name} onClick={who('artist', name)}>{name}</button>
            ))}
          {record.labels[0] && (
            <button type="button" className="by-label" onClick={who('label', record.labels[0])}>{record.labels[0]}</button>
          )}
        </p>
        <TrackLine sku={record.sku} />
      </Fragment>
      {dock}
      <Fragment key={`rest ${record.sku}`}>
        <p className="meta">{meta}</p>
        {priced && later && <p className="meta"><PriceLine /></p>}
        {priced && <Say as="p" className="meta" english="Other countries: taxes and delivery are settled at checkout." />}
        <WalkNote stop={stop} />
        {sold && genre && (
          <RecordStrip genre={genre} except={record.sku} title={t('{genre} you can buy today', { genre: genreName })} />
        )}
        <TrackList sku={record.sku} />
        {(genre || stop.kind === 'city') && <PlaceText stop={stop} genre={genre} />}
        {!genre && (
          <section className="block">
            <h3>On the map</h3>
            <Say as="p" english="No hill for this record yet. The shop files it under {styles}." values={{ styles: styles.join(', ') }} />
          </section>
        )}
        {view.kind === 'buy' && (
          <section className="block buying">
            <Say as="h3" english="Buying" />
            <Say as="p" english="Sold by YOYAKU SARL, 14 boulevard de la Chapelle, 75018 Paris. Delivery from {delivery} in France. 14-day right of withdrawal." values={{ delivery: amount(DELIVERY) }} />
            <p className="links">
              <a href={shopPage('shipping-rates', lang)}><Say english="Delivery prices" /><Out /></a>
              <a href={shopPage('faq', lang)}><Say english="Right of withdrawal" /><Out /></a>
            </p>
          </section>
        )}
        <p className="links">
          <a href={record.url}><Say english="This record on yoyaku.io" /><Out /></a>
          <ShareButton target={{ kind: 'record', id: record.sku, title: record.title }} />
        </p>
        <SiteLinks />
      </Fragment>
    </article>
  )
}
