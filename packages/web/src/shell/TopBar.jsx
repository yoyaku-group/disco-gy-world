// Owner: lot 1 (shell). The bar at the top.
// Props: none. States: map (name of the site and "Menu"), stop or page (back button
// named after where it leads), stop (also Share, Search and Basket), a very small
// window (Search and Basket always). On a computer a stop keeps Share and Close in
// its own header.
import useStore, { isSiteName } from '../stores/useStore'
import useShopStore from '../stores/useShopStore'
import useDevice from '../hooks/useDevice'
import { langOf, t, useLanguage } from '../lib/words'
import BasketCount from '../shop/BasketCount'
import ShareButton from '../panels/ShareButton'
import Icon from './Icon'
import useShopView from './useShopView'
import { openSearch } from './actions'

const BAR_PAGES = ['stock', 'search', 'basket']

export default function TopBar() {
  useLanguage()
  const stop = useStore((s) => s.stop)
  const page = useStore((s) => s.page)
  const from = useStore((s) => s.from)
  const inBasket = useShopStore((s) => s.basket.length)
  const { off } = useShopView()
  const { layout } = useDevice()
  const { back, home, openPage } = useStore.getState()

  const computer = layout === 'computer'
  const inStop = !!stop && !page && !computer
  const up = page ? !BAR_PAGES.includes(page.name) || !!stop : inStop
  const tools = inStop || layout === 'small'
  const basket = inBasket === 0 ? t('Basket')
    : inBasket === 1 ? t('Basket, 1 record') : t('Basket, {n} records', { n: inBasket })

  return (
    <div className="top" data-part="TopBar">
      {up ? (
        <button type="button" className="back" data-key="back" onClick={back}>
          <Icon name="back" />{isSiteName(from) ? <span lang={langOf(from)}>{t(from)}</span> : <span>{from}</span>}
        </button>
      ) : (
        <button type="button" className="wordmark" onClick={home}>
          DiscoWorld <small>by YOYAKU</small>
        </button>
      )}
      <span className="top-tools">
        {inStop && <ShareButton target={{ kind: stop.kind, id: stop.id, title: stop.title }} />}
        {tools && (
          <button type="button" className="tool" aria-label={t('Search')} onClick={openSearch}>
            <Icon name="search" />
          </button>
        )}
        {tools && !off && (
          <button type="button" className="tool" aria-label={basket} onClick={() => openPage({ name: 'basket' })}>
            <Icon name="bag" /><BasketCount />
          </button>
        )}
        {page?.name !== 'menu' && !inStop && (
          <button type="button" className="menu" onClick={() => openPage({ name: 'menu' })}>{t('Menu')}</button>
        )}
      </span>
    </div>
  )
}
