// One record, close up: its picture and its details. Over the page.
// Props: record (null: closed), list (what plays after it), dig, onYear, onClose.
import { useEffect, useRef } from 'react'
import { t, useLanguage } from '../lib/words'
import { CloseIcon } from '../player/icons'
import Details from './Details'
import { Picture } from './Wall'

export default function Sheet({ record, list, dig, onYear, onClose }) {
  useLanguage()
  const dialog = useRef(null)
  useEffect(() => {
    if (record && !dialog.current.open) dialog.current.showModal()
    if (!record && dialog.current.open) dialog.current.close()
  }, [record])
  return (
    <dialog ref={dialog} className="sheet" aria-labelledby="sheet-title" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      {record && (
        <div className="sheet-in">
          <Picture record={record} eager />
          <div className="sheet-words details">
            <h2 id="sheet-title" tabIndex={-1}>{record.title}</h2>
            <Details record={record} list={list} dig={dig} onYear={onYear} leave={(then) => { onClose(); then() }} />
          </div>
          <button type="button" className="sheet-close" aria-label={t('Close')} onClick={onClose}><CloseIcon /></button>
        </div>
      )}
    </dialog>
  )
}
