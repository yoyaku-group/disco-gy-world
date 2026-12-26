// "In stock": "By genre", "Newest", "Lowest price".
// Props: page (page.q: the order). States: loading (grey rows), list, failed, silent shop.
import useStore from '../stores/useStore'
import useShopStore from '../stores/useShopStore'
import { count, langOf, t, useLanguage } from '../lib/words'
import { Failed, Loading } from './ListState'
import PriceLine from './PriceLine'
import { Say } from './RecordDock'
import RecordStrip from './RecordStrip'
import { useList } from './records'
import Rows from './Rows'
import Seg from './Seg'

const ORDERS = [['genre', 'By genre'], ['new', 'Newest'], ['price_asc', 'Lowest price']]

function Flat({ sort }) {
  const list = useList({ state: 'buy', sort })
  if (list.status === 'loading') return <Loading />
  if (list.status === 'failed') return <Failed retry={list.retry} />
  return <Rows records={list.records} next={list.next} more={list.more} />
}

function Bin({ genre, n, silent }) {
  const all = () => useStore.getState().openPage({ name: 'place', id: genre.slug })
  const hue = useStore((s) => s.map?.families.find((f) => f.id === genre.family)?.hue)
  return (
    <section className="bin">
      <div className="bin-head">
        <h3><i className="dot dot-stock" style={{ backgroundColor: `hsl(${hue} 38% 68%)` }} aria-hidden="true" />{genre.name}</h3>
        <button
          type="button"
          className="link"
          onClick={all}
          lang={langOf(silent ? 'See all' : 'See all {n}')}
          aria-label={silent ? t('See all in {genre}', { genre: genre.name }) : t('See all {n} in {genre}', { n: count(n), genre: genre.name })}
        >
          {silent ? t('See all') : t('See all {n}', { n: count(n) })}
        </button>
      </div>
      <RecordStrip genre={genre.slug} line={false} />
    </section>
  )
}

/** The genres with records, the fullest first, then those no hill holds yet. */
function ByGenre({ silent }) {
  const map = useStore((s) => s.map)
  const counts = useShopStore((s) => s.counts)
  const unplaced = useShopStore((s) => s.unplaced)
  const counted = useShopStore((s) => s.counted)
  const failed = useShopStore((s) => s.failed)
  if (map && (failed || counted === false)) return <Failed retry={() => useShopStore.getState().refresh()} />
  if (!map || !counted) return <Loading />
  const bins = map.genres.filter((g) => counts[g.slug] > 0)
    .sort((a, b) => counts[b.slug] - counts[a.slug] || a.name.localeCompare(b.name))
  return (
    <>
      {bins.map((genre) => <Bin key={genre.slug} genre={genre} n={counts[genre.slug]} silent={silent} />)}
      {!silent && unplaced > 0 && (
        <Say
          as="p"
          className="after soft"
          english={unplaced === 1 ? '1 more record has no hill yet. Find it under Newest or in Search.' : '{n} more records have no hill yet. Find them under Newest or in Search.'}
          values={{ n: count(unplaced) }}
        />
      )}
    </>
  )
}

export default function StockPage({ page }) {
  useLanguage()
  const silent = useShopStore((s) => s.health !== 'ok')
  const priced = useShopStore((s) => s.health === 'ok' && s.ready && s.mode !== 'off')
  const total = useShopStore((s) => (s.health === 'ok' && s.mode !== 'off' ? s.total : null))
  const sort = page.q === 'new' || page.q === 'price_asc' ? page.q : 'genre'
  const choose = (key) => useStore.getState().openPage({ name: 'stock', q: key })

  return (
    <div className="stock" data-part="StockPage">
      {total === null
        ? <Say as="p" className="sub" english="Records of YOYAKU, Paris" />
        : <Say as="p" className="sub" english="{n} records at YOYAKU, Paris" values={{ n: count(total) }} />}
      {silent && <Say as="p" className="notice warn" role="status" english="No prices right now. They come back by themselves." />}
      {priced && <p><PriceLine /></p>}
      <Seg value={sort} options={ORDERS} onChoose={choose} />
      {sort === 'genre' ? <ByGenre silent={silent} /> : <Flat key={sort} sort={sort} />}
    </div>
  )
}
