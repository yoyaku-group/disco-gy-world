// Owner: lot 1 (shell). Props: none. States: the current view (aria-current).
import useStore from '../stores/useStore'

const VIEWS = [['genres', 'Genres'], ['earth', 'Cities'], ['planet', 'Planet']]

export default function ViewSwitch() {
  const view = useStore((s) => s.view)
  const setView = useStore((s) => s.setView)
  return (
    <div className="view-switch" role="group" aria-label="Views" data-part="ViewSwitch">
      {VIEWS.map(([id, label]) => (
        <button key={id} type="button" aria-current={view === id ? 'true' : undefined} onClick={() => setView(id)}>
          {label}
        </button>
      ))}
    </div>
  )
}
