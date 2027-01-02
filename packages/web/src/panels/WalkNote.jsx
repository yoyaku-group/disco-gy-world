// On a walk: "Stop {i} of {n}, {walk}", its note, "See the whole walk".
// Props: stop. States: not on a walk (nothing), on a walk.
import useStore from '../stores/useStore'
import { t, useLanguage } from '../lib/words'
import { useData } from './data'
import { SHARED, resolveWalk } from './walks'

export default function WalkNote({ stop }) {
  useLanguage()
  const walk = useStore((s) => s.walk)
  const details = useData('details', !!walk).data
  const map = useStore((s) => s.map)
  const cities = useStore((s) => s.cities)
  const walked = walk && resolveWalk({ id: walk.id }, { details, map, cities })
  const here = walked?.stops[walk.i]
  if (!here || here.kind !== stop?.kind || here.id !== stop.id) return null

  const whole = () => useStore.getState().openPage(walked.shared
    ? { name: 'walk', id: SHARED, q: walked.code }
    : { name: 'walk', id: walked.id })
  return (
    <div className="walk-note" data-part="WalkNote" data-walk={walked.shared ? SHARED : walked.id}>
      <h3>{t('Stop {i} of {n}, {walk}', { i: walk.i + 1, n: walked.stops.length, walk: walked.title ?? t('A shared walk') })}</h3>
      {here.note && <p>{here.note}</p>}
      <button type="button" className="link" onClick={whole}>{t('See the whole walk')}</button>
    </div>
  )
}
