import { addressOf } from '../hooks/useUrlState'
// A full list over the map or over a stop.
// Props: none. Each page component gets `page` ({ name, id?, q? }); Page adds the
// title and the site links. On a computer the column has its own Close.
import { lazy, Suspense, useEffect } from 'react'
import useStore, { isSiteName, titleOfPage } from '../stores/useStore'
import useDevice from '../hooks/useDevice'
import { langOf, t, useLanguage } from '../lib/words'
import StockPage from '../shop/StockPage'
import PlacePage from '../shop/PlacePage'
import BasketPage from '../shop/BasketPage'
import KeptPage from '../player/KeptPage'
import WalkPage from '../panels/WalkPage'
import RecordShopsPage from '../panels/RecordShopsPage'
import SearchPage from './SearchPage'
import PlacesPage from './PlacesPage'
import MenuPage from './MenuPage'
import KeyboardPage from './KeyboardPage'
import SiteLinks from './SiteLinks'
import Icon from './Icon'

const COMPONENTS = {
  browse: lazy(() => import('../explore/Browse')),
  radio: lazy(() => import('../explore/Radio')),
  stock: StockPage, search: SearchPage, basket: BasketPage, place: PlacePage, places: PlacesPage,
  kept: KeptPage, walk: WalkPage, shops: RecordShopsPage, menu: MenuPage, keys: KeyboardPage,
}

export default function Page() {
  useLanguage()
  const page = useStore((s) => s.page)
  const stop = useStore((s) => s.stop)
  const title = useStore((s) => (s.page ? titleOfPage(s) : ''))
  const { layout } = useDevice()
  const { back, home, loadCities, loadDetails } = useStore.getState()
  const computer = layout === 'computer'

  // A reload lands on a page before its data: the title and the lists need it.
  useEffect(() => {
    if (page.name === 'walk') loadDetails()
    if (page.name === 'shops' || page.name === 'place') loadCities()
  }, [page.name, loadCities, loadDetails])

  const Content = COMPONENTS[page.name]
  if (!Content) return null // unknown names are ignored
  const ours = isSiteName(title)
  return (
    <section className="page layer layer-page" data-part="Page" data-page={page.name} data-covers={computer ? 'right' : undefined}>
      <div className="page-head">
        <h1 tabIndex={-1} className={page.name === 'search' ? 'sr' : undefined} lang={ours ? langOf(title) : undefined}>
          {ours ? t(title) : title}
        </h1>
        {computer && (
          <button type="button" className="tool close" aria-label={t('Close')} onClick={stop ? back : home}>
            <Icon name="close" />
          </button>
        )}
      </div>
      <Suspense fallback={<p role="status" className="list-waits">…</p>}><Content page={page} /></Suspense>
      {['browse','radio'].includes(page.name) && /iPhone|iPad/.test(navigator.userAgent) &&
        <a className="link" href={'yoyaku://world' + addressOf(useStore.getState()).slice(1)}>{t('Open in YOYAKU')} ↗</a>}
      <SiteLinks rows={page.name === 'menu'} />
    </section>
  )
}
