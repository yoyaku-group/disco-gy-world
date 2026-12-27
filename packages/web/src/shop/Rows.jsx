// A full list of the shop's records (useList), read a page at a time as its
// end comes near. A thumb that gets there first finds grey rows.
import { Failed, GreyRows } from './ListState'
import { useNear } from './near'
import RecordRow from './RecordRow'

export default function Rows({ list: { records, next, missed, more, retry } }) {
  const [end] = useNear(more, records.length)
  return (
    <>
      <ul className="records">
        {records.map((record) => <li key={record.sku}><RecordRow record={record} list={records} /></li>)}
      </ul>
      {next && <div className="list-end" ref={end} />}
      {next && !missed && <GreyRows key={records.length} rows={3} />}
      {missed && <Failed retry={retry} text="The rest of this list did not load." />}
    </>
  )
}
