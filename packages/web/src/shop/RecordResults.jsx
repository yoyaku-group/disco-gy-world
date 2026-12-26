// Owner: lot 2 (shop). "Records at YOYAKU" in the search results.
// Props: q. States: loading, records, nothing, failed, silent shop.
import useShopStore from '../stores/useShopStore'
import { t, useLanguage } from '../lib/words'
import { Failed, Loading } from './ListState'
import PriceLine from './PriceLine'
import RecordRow from './RecordRow'
import { useRecordSearch } from './records'

export default function RecordResults({ q }) {
  useLanguage()
  const { status, records, retry } = useRecordSearch(q)
  const silent = useShopStore((s) => s.health !== 'ok')
  const priced = useShopStore((s) => s.health === 'ok' && s.ready && s.mode !== 'off')
  return (
    <div className="record-results" data-part="RecordResults" aria-busy={status === 'loading'}>
      {(records.length > 0 || status !== 'ok') && <h2>{silent ? t('Records') : t('Records at YOYAKU')}</h2>}
      {status === 'loading' && <Loading rows={3} />}
      {status === 'failed' && <Failed retry={retry} />}
      {records.length > 0 && (
        <>
          {priced && <p><PriceLine /></p>}
          <ul className="records">
            {records.map((record) => (
              <li key={record.sku}><RecordRow record={record} list={records} /></li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
