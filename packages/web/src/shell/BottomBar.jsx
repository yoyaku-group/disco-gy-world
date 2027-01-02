// "Map", "In stock", "Search", "Basket". Hidden while a stop is
// open, except on a computer, where the stop has its own column.
// Props: none. States: the current tab (aria-current); the count stands beside "Basket".
// With the shop off, only "Map" and "Search" stay.
import useStore from '../stores/useStore'
import BasketCount from '../shop/BasketCount'
import { langOf, t, useLanguage } from '../lib/words'
import Icon from './Icon'
import useShopView from './useShopView'
import { openSearch } from './actions'

export default function BottomBar() {
  useLanguage()
  const page = useStore((s) => s.page?.name)
  const { off } = useShopView()
  const { home, openPage } = useStore.getState()
  const tab = (name, icon, label, run, extra) => (
    <button
      type="button"
      data-key={`tab-${name}`}
      aria-current={(page ?? 'map') === name ? 'page' : undefined}
      onClick={run}
    >
      <Icon name={icon} />
      <span lang={langOf(label)}>{t(label)}</span>
      {extra}
    </button>
  )

  return (
    <nav className="bar" aria-label={t('Sections')} data-part="BottomBar">
      {tab('map', 'map', 'Map', home)}
      {tab('browse', 'browse', 'Browse', () => openPage({ name: 'browse' }))}
      {tab('radio', 'radio', 'Radio', () => openPage({ name: 'radio' }))}
      {!off && tab('stock', 'crate', 'In stock', () => openPage({ name: 'stock' }))}
      {tab('search', 'search', 'Search', openSearch)}
      {!off && tab('basket', 'bag', 'Basket', () => openPage({ name: 'basket' }), <BasketCount />)}
    </nav>
  )
}
