// The record in front, in the order of the page.
// Props: record, stop, dock (element, placed after the track line). The sheet and its dock
// stay from one record to the next; what is said of the record is drawn anew, by its key.
// States: buy and every other purchase state; on a walk; no genres ("On the map").
import { Fragment, useEffect, useRef, useState } from 'react'
import useStore from '../stores/useStore'
import useShopStore, { watch } from '../stores/useShopStore'
import useDevice from '../hooks/useDevice'
import { pulse } from '../lib/pulse'
import { DELIVERY, amount, langOf, t, useLanguage } from '../lib/words'
import KeepButton from '../player/KeepButton'
import TrackLine from '../player/TrackLine'
import TrackList from '../player/TrackList'
import WalkNote from '../panels/WalkNote'
import PlaceText from '../panels/PlaceText'
import ShareButton from '../panels/ShareButton'
import SiteLinks from '../shell/SiteLinks'
import { Out } from './icons'
import { inLanguage, shopPage } from './offer'
import PriceLine from './PriceLine'
import { Say } from './RecordDock'
import RecordStrip from './RecordStrip'
import { seen } from './seen'
import useDockRoom from './useDockRoom'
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

const isVarious = (artists) => !artists.length || artists[0] === 'Various Artists'

export default function RecordSheet({ record, stop, dock }) {
  const [lang] = useLanguage()
  const view = useView(record)
  const sheet = useRef(null)
  const tall = useDockRoom(sheet)
  const computer = useDevice().layout === 'computer'
  // On a computer the words about the genre wait behind one line, so that the sleeves, the
  // tracks and the buttons stand on the screen together. Open, they stay from record to record.
  const [about, setAbout] = useState(false)
  useLiveCheck(record)
  const genre = stop.kind === 'genre' && record.genres.includes(stop.id) ? stop.id : record.genres[0]
  const genreName = useStore((s) => s.map?.genres.find((g) => g.slug === genre)?.name ?? genre)
  const world = useStore((s) => s.map?.genres)
  const hills = record.genres.map((slug) => world?.find((g) => g.slug === slug)?.name).filter(Boolean)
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
  // Its hills first: the shop sends its styles in the order of the alphabet.
  const kinds = [...new Set([...hills, ...styles])].slice(0, 3)
  const meta = [record.sku, record.year, record.format, record.bpm && `${record.bpm} BPM`, record.camelot, kinds.join(', ')].filter(Boolean).join(' · ')

  // The page of the shop is offered once: here beside Buy, in the dock in every other state.
  const links = (
    <p className="links">
      {view.kind === 'buy' && <a href={inLanguage(record.url, lang)}><Say english="This record on yoyaku.io" /><Out /></a>}
      <ShareButton target={{ kind: 'record', id: record.sku, title: record.title }} />
    </p>
  )

  return (
    <article className={tall ? 'sheet tall' : 'sheet'} data-part="RecordSheet" data-sku={record.sku} ref={sheet}>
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
          {record.artists.length > 2 && !isVarious(record.artists) && <span lang={langOf('and more')}>{t('and more')}</span>}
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
        <TrackList sku={record.sku} awaited={record.has_audio} />
        {computer && (
          <div className="sheet-more">
            {genre && stop.kind !== 'city' && (
              <button type="button" className="about-line" aria-expanded={about} onClick={() => setAbout(!about)}>About {genreName}</button>
            )}
            {links}
          </div>
        )}
        {computer && about && genre && stop.kind !== 'city' && <PlaceText stop={stop} genre={genre} />}
        {(computer ? stop.kind === 'city' : genre || stop.kind === 'city') && <PlaceText stop={stop} genre={genre} />}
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
        {!computer && links}
        <SiteLinks />
      </Fragment>
    </article>
  )
}
