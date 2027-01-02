import { useState, useEffect, useRef } from 'react'
import { t, useLanguage } from '../lib/words'
import { radio } from './radio'
import { askRecords } from '../shop/records'
import usePlayerStore from '../stores/usePlayerStore'
import RecordRow from '../shop/RecordRow'
import Video from './Video'

/** The station also sends bags and slipmats: no style of music, no entry at Discogs, not in our records. */
const isRecord = (row) => !!row.record || !row.styles || !!Number(row.discogs_id)
  || row.styles.some((style) => style !== 'Merchandising')

function Queue({ station }) {
  const [queue, setQueue] = useState()
  const [feedback, setFeedback] = useState({})
  const [message, setMessage] = useState('')
  const [exclude, setExclude] = useState([]) // what is on the page: the next records come after it
  const [more, setMore] = useState('') // '', waiting, failed, end
  const [attempt, retry] = useState(0)
  const current = usePlayerStore((s) => s.current?.sku)
  const pending = useRef()
  const shown = useRef(new Set())
  useEffect(() => { shown.current = new Set(queue?.map((r) => r.product_id)) }, [queue])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function read() {
      const params = new URLSearchParams({ station, limit: 30, exclude: exclude.join(',') })
      const { queue } = await radio('queue?' + params, undefined, signal)
      const records = await askRecords(queue.map((r) => r.sku).filter(Boolean), signal)
      if (signal.aborted) return
      const rows = queue.map((r) => ({ ...r, record: records.get(r.sku) }))
      if (!exclude.length) return setQueue(rows)
      // The service leaves out the last 150 only: what is already here may come again.
      const fresh = rows.filter((r) => !shown.current.has(r.product_id))
      setQueue((before) => [...before, ...fresh])
      setMore(fresh.length ? '' : 'end')
    }
    read().catch(() => {
      if (signal.aborted) return
      if (exclude.length) setMore('failed')
      else setQueue(null)
    })
    return () => controller.abort()
  }, [station, attempt, exclude])
  useEffect(() => () => pending.current?.abort(), [])

  async function video(row) {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    controller.product = row.product_id
    setMessage('…')
    try {
      const result = await radio('youtube?product_id=' + row.product_id + '&track_index=0', undefined, controller.signal)
      if (controller.signal.aborted) return
      if (!/^[\w-]{11}$/.test(result.youtube_id || '')) throw Error()
      setMessage('')
      const player = usePlayerStore.getState()
      if (player.youtube === 'no') player.ask()
      else player.playVideo({ video: result.youtube_id, title: row.title, section: 'radio', product: row.product_id })
    } catch { if (!controller.signal.aborted) setMessage(t('No video available')) }
  }
  function playRadio(record, list) {
    pending.current?.abort()
    setMessage('')
    const player = usePlayerStore.getState()
    if (player.current?.sku === record.sku && player.list === player.radioList) return player.toggle()
    player.unlock()
    usePlayerStore.setState({ radioList: list })
    player.play(record, 0, list, 1)
  }

  async function mark(row, action) {
    if (action === 'dislike' && pending.current?.product === row.product_id) {
      pending.current.abort()
      setMessage('')
    }
    try {
      await radio(action, { product_id: row.product_id })
      setFeedback((previous) => ({ ...previous, [row.product_id]: action }))
      setMessage((now) => (now === '…' ? now : '')) // the answer to an older tap
      if (action === 'dislike') {
        const player = usePlayerStore.getState()
        if (player.video?.section === 'radio' && player.video.product === row.product_id) player.quit()
        else player.skipRadio(row.sku)
      }
    } catch { setMessage(t('Please try again')) }
  }
  function next() {
    if (more === 'waiting') return
    setMore('waiting')
    setExclude(queue.map((r) => r.product_id).slice(-150)) // a new list each time: it asks again
  }
  if (queue === undefined) return <p role="status">…</p>
  if (!queue) return <p role="alert">{t('This station did not answer.')} <button className="link" onClick={() => { setQueue(); retry(attempt+1) }}>{t('Retry')}</button></p>
  if (!queue.length) return <p role="status">{t('Nothing more on this station.')}</p>
  const visible = queue.filter((r) => isRecord(r) && feedback[r.product_id] !== 'dislike')
  const playable = visible.map((r) => r.record).filter((r) => r?.has_audio)
  return <>
    <Video section="radio" />
    {message && <p role="status">{message}</p>}
    {!!playable.length && <button className="start-radio" onClick={() => playRadio(playable[0], playable)}>
      ▶ {t('Play station')}
    </button>}
    {visible.map((row) => <article key={row.product_id} className="radio-item" data-active={current === row.sku}>
      {row.record ? <RecordRow record={row.record} list={playable} onListen={playRadio} /> : <p><b>{row.title}</b><br />{row.artist}</p>}
      <p className="soft">{[row.year, !row.record && row.label, row.sku].filter(Boolean).join(' · ')}</p>
      <div className="radio-actions">
        <button onClick={() => video(row)}>{t('Play the video')}</button>
        <button aria-pressed={feedback[row.product_id] === 'like'} onClick={() => mark(row,'like')}>♡ {t('Like')}</button>
        <button onClick={() => mark(row,'dislike')}>{t('Less like this')}</button>
      </div>
    </article>)}
    {more === 'end' && <p role="status">{t('Nothing more on this station.')}</p>}
    {more === 'failed' && <p role="alert">{t('This station did not answer.')}</p>}
    {more !== 'end' && <button className="link" aria-disabled={more === 'waiting' || undefined} onClick={next}>{t(more === 'failed' ? 'Retry' : 'Show more')}</button>}
  </>
}

export default function Radio() {
  useLanguage()
  const [station, select] = useState('for_you')
  return <section className="explore">
    <div className="modes">
      {[['for_you','For you'],['fresh','New arrivals'],['deep_dig','Deep cuts']].map(([id,label]) =>
        <button key={id} aria-pressed={id === station} onClick={() => select(id)}>{t(label)}</button>)}
    </div>
    <Queue key={station} station={station} />
  </section>
}
