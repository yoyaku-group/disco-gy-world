// Props: none. States: the current view (aria-current).
import useStore from '../stores/useStore'
import { t, useLanguage } from '../lib/words'

const VIEWS = [['genres', 'Genres'], ['earth', 'Cities'], ['planet', 'Planet']]

export default function ViewSwitch() {
  useLanguage()
  const view = useStore((s) => s.view)
  const setView = useStore((s) => s.setView)
  return (
    <div className="view-switch" role="group" aria-label={t('Views')} data-part="ViewSwitch">
      {VIEWS.map(([id, label]) => (
        <button key={id} type="button" aria-current={view === id ? 'true' : undefined} onClick={() => setView(id)}>
          {t(label)}
        </button>
      ))}
    </div>
  )
}
