// The switch "Genres" "Cities" "Planet" and the zoom buttons.
// Props: zoomOnly (a computer, beside an open place or a page). States: the current view.
import useSceneStore from '../stores/useSceneStore'
import ViewSwitch from '../components/ViewSwitch'
import Icon from './Icon'
import { t, useLanguage } from '../lib/words'

export default function MapButtons({ zoomOnly = false }) {
  useLanguage()
  const zoomBy = useSceneStore((s) => s.zoomBy)
  return (
    <div className="map-buttons" data-part="MapButtons">
      {!zoomOnly && <ViewSwitch />}
      <span className="zoom" role="group" aria-label={t('Zoom')}>
        <button type="button" aria-label={t('Zoom out')} onClick={() => zoomBy(1 / 1.4)}><Icon name="minus" /></button>
        <button type="button" aria-label={t('Zoom in')} onClick={() => zoomBy(1.4)}><Icon name="plus" /></button>
      </span>
    </div>
  )
}
