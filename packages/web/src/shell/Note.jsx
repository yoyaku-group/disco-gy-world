// Owner: lot 1 (shell). The one note on screen: note(text, { label, run }).
// Props: none. States: none, note, note with a button. Leaves when the screen changes.
import { useEffect } from 'react'
import { clearNote, useNote } from '../lib/announce'
import useStore from '../stores/useStore'

export default function Note() {
  const current = useNote((s) => s.note)
  const screen = useStore((s) => `${s.view}/${s.stop?.kind}:${s.stop?.id}/${s.page?.name}`)
  useEffect(() => () => clearNote(), [screen])
  if (!current) return null
  return (
    <p className="note" data-part="Note">
      {current.text}
      {current.run && <button type="button" className="link" onClick={current.run}>{current.label}</button>}
    </p>
  )
}
