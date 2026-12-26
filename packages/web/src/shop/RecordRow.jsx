// Owner: lot 2 (shop). One record of a list, everywhere.
// Props: record, list (the records around it: opening keeps the list as the row).
// States: buy with price, other states in short words, silent, sold.
import Cover from './Cover'
import PriceTag from './PriceTag'
import { openRecord } from './openRecord'
import { who } from './offer'

export default function RecordRow({ record, list = [record] }) {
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
    </div>
  )
}
