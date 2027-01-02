// "Records at YOYAKU" in the search results.
// Props: search (what useRecordSearch gives). States: loading, records, nothing, failed, silent shop.
import useShopStore from '../stores/useShopStore'
import { t, useLanguage } from '../lib/words'
import { Failed, Loading } from './ListState'
import PriceLine from './PriceLine'
import RecordRow from './RecordRow'
import { Say } from './RecordDock'

export default function RecordResults({ search: { status, records, cut, retry } }) {
  useLanguage()
  const silent = useShopStore((s) => s.health !== 'ok')
  const priced = useShopStore((s) => s.health === 'ok' && s.ready && s.mode !== 'off')
  return (
    <div className="record-results" data-part="RecordResults" aria-busy={status === 'loading'}>
      {(records.length > 0 || status !== 'ok') && <Say as="h2" english={silent ? 'Records' : 'Records at YOYAKU'} />}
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
          {cut && <p className="soft">{t('These are the first {n} records. One more word finds the others.', { n: records.length })}</p>}
        </>
      )}
    </div>
  )
}
