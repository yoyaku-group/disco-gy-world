// The square picture of a record: on the page of the years, and in Explore.
// Props: record ({ id, picture }), eager (boolean).
import { useEffect, useState } from 'react'
import './picture.css'

const AGAIN = 3 // times a refused picture is asked for once more

/** The picture over a drawn record, which stays in sight while it comes, or when there is none. */
export default function Picture({ record, eager = false }) {
  // A picture that the server never made may be refused while it makes the others: ask again.
  const [missed, setMissed] = useState({})
  const { times = 0, waiting = false } = missed.picture === record.picture ? missed : {}
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setMissed((m) => ({ ...m, waiting: false })), 2000 * times + Math.random() * 1000)
    return () => clearTimeout(timer)
  }, [waiting, times])
  return (
    <span className="picture" style={{ '--turn': `${(record.id * 47) % 360}deg` }} aria-hidden="true">
      <i />
      {record.picture && !waiting && times <= AGAIN && (
        <img key={times} src={record.picture} alt="" width="400" height="400" decoding="async" loading={eager ? 'eager' : 'lazy'} onError={() => setMissed({ picture: record.picture, times: times + 1, waiting: times < AGAIN })} />
      )}
    </span>
  )
}
