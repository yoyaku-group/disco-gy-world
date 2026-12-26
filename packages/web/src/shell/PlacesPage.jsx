// Owner: lot 1 (shell). "All places". Props: page. States: map not there yet, silent shop.
import { langOf, t, useLanguage } from '../lib/words'
import PlaceRows from './PlaceRows'
import useShopView from './useShopView'

const NUMBER = 'The number is what you can buy today.'

export default function PlacesPage() {
  useLanguage()
  const { numbers } = useShopView()
  return (
    <div data-part="PlacesPage">
      {numbers && <p className="soft page-sub" lang={langOf(NUMBER)}>{t(NUMBER)}</p>}
      <PlaceRows />
    </div>
  )
}
