// One sleeve of the row of a stop.
// Props: record (a record of /api/shop), front (boolean), sleeve (sleeveOf() its edition, once known).
// States: loading, cover, no cover or cover that fails (plain sleeve of the map).
import Cover from './Cover'
import { t } from '../lib/words'

export default function RecordSleeve({ record, front = false, sleeve }) {
  return (
    <div className="sleeve" data-part="RecordSleeve" data-front={front || undefined}>
      <Cover record={record} sleeve={sleeve} large eager={front} alt={t('Sleeve of {title}', { title: record.title })} />
    </div>
  )
}
