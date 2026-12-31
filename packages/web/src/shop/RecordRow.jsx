// One record of a list, everywhere.
// Props: record, list (the records around it: opening keeps the list as the row).
// States: buy with price, other states in short words, silent, sold.
import usePlayerStore from '../stores/usePlayerStore'
import { t, useLanguage } from '../lib/words'
import Icon from '../shell/Icon'
import Cover from './Cover'
import PriceTag from './PriceTag'
import { openRecord } from './openRecord'
import { who } from './offer'

export default function RecordRow({ record, list = [record], onListen }) {
  useLanguage()
  const playing = usePlayerStore((s) => s.current?.sku === record.sku && (s.status === 'playing' || s.status === 'loading'))
  const listen = () => {
    if (onListen) return onListen(record, list)
    const player = usePlayerStore.getState()
    if (player.current?.sku === record.sku) return player.toggle()
    player.unlock()
    player.play(record, 0, list, 0)
  }
  return (
    <div className="record-row" data-part="RecordRow">
      <button type="button" data-sku={record.sku} onClick={() => openRecord(record, list)}>
        <Cover record={record} />
        <span className="record-words">
          <b>{record.title}</b>
          <span>{who(record)}</span>
          <small>{[record.labels?.[0], record.format].filter(Boolean).join(' · ')}</small>
        </span>
        <PriceTag record={record} />
      </button>
      {record.has_audio && <button className="row-play" type="button" aria-label={t(playing ? 'Pause {title}' : 'Play {title}', { title: record.title })} onClick={listen}>
        {playing ? 'Ⅱ' : <Icon name="play" />}
      </button>}
    </div>
  )
}
