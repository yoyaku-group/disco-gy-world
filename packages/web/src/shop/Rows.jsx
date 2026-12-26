// Owner: lot 2 (shop). A full list of the shop's records, read a page at a time as its
// end comes near.
import { useNear } from './near'
import RecordRow from './RecordRow'

export default function Rows({ records, next, more }) {
  const [end] = useNear(more ?? (() => {}))
  return (
    <>
      <ul className="records">
        {records.map((record) => <li key={record.sku}><RecordRow record={record} list={records} /></li>)}
      </ul>
      {/* Drawn again after each page: an end that is still near asks for the next one. */}
      {next && <div className="list-end" ref={end} key={records.length} />}
    </>
  )
}
