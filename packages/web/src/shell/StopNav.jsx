// Previous and "Next" around the play button. The buttons are
// updated, never replaced.
// Props: children (the play button), end ({ name, open } of the next place once past
// the last card). States: first position (Previous cannot act), past the last card
// ("Next" names the next place, or cannot act when there is none).
import { t, useLanguage } from '../lib/words'
import useStore from '../stores/useStore'
import Icon from './Icon'

export default function StopNav({ children, end }) {
  useLanguage()
  const index = useStore((s) => s.index)
  const step = useStore((s) => s.step)
  const first = index === 0
  const blocked = end === null

  const next = () => (end ? end.open() : !blocked && step(1))

  return (
    <div className="stop-nav" data-part="StopNav">
      <button
        type="button"
        className="stop-previous"
        data-key="previous"
        aria-label={t('Previous')}
        aria-disabled={first}
        onClick={() => !first && step(-1)}
      >
        <Icon name="back" />
      </button>
      <span className="stop-play">{children}</span>
      <button type="button" className="stop-next" data-key="next" aria-disabled={blocked} onClick={next}>
        <span>{end?.name ?? t('Next')}</span>
        <Icon name="next" />
      </button>
    </div>
  )
}
