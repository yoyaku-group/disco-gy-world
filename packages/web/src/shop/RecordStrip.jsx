// A strip of the records of a genre that can be bought today.
// Props: genre (slug); title (heading, shown only with records), except (reference left
// out), line (false when the price line already stands above).
// States: loading (near the screen), records, failed, none. Its place is kept by the
// shell (useKeepPlace), under `data-strip`.
import { useMemo } from 'react'
import useStore from '../stores/useStore'
import useShopStore from '../stores/useShopStore'
import Cover from './Cover'
import PriceLine from './PriceLine'
import PriceTag from './PriceTag'
import { Failed } from './ListState'
import { useNear } from './near'
import { openInGenre } from './openRecord'
import { who } from './offer'
import { useStopRecords } from './records'

const MOST = 8

export default function RecordStrip({ genre, title, except, line = true }) {
  const [root, near] = useNear()
  const stop = useMemo(() => (near ? { kind: 'genre', id: genre, skus: [] } : null), [near, genre])
  const name = useStore((s) => s.map?.genres.find((g) => g.slug === genre)?.name)
  const { status, records, retry } = useStopRecords(stop)
  const offers = useShopStore((s) => s.offers)
  const heard = useShopStore((s) => s.health === 'ok')
  const priced = useShopStore((s) => s.health === 'ok' && s.ready && s.mode !== 'off')
  // A record that is no longer to buy leaves, unless the shop cannot say so.
  const shown = records
    .filter((r) => r.sku !== except && (!heard || (offers[r.sku] ?? r).state === 'buy'))
    .slice(0, MOST)

  const some = shown.length > 0

  return (
    <div className="strip-block" data-part="RecordStrip" ref={root}>
      {status === 'loading' && (
        <ul className="strip strip-wait" aria-hidden="true">
          {[0, 1, 2].map((i) => <li key={i}><i /><b /></li>)}
        </ul>
      )}
      {status === 'failed' && <Failed retry={retry} />}
      {some && (
        <>
          {title && <h3>{title}</h3>}
          {line && priced && <p><PriceLine /></p>}
          <ul className="strip" data-strip={genre} aria-label={name}>
            {shown.map((record) => (
              <li key={record.sku}>
                <button type="button" data-sku={record.sku} onClick={() => openInGenre(record, genre, records)}>
                  <Cover record={record} />
                  <b>{record.title}</b>
                  <small>{who(record)}</small>
                  <PriceTag record={record} />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
