// Owner: lot 1 (shell). What the 3D world is doing, said on the map.
// Props: map (the map is on screen). States: drawing, coming back, stopped, none.
// A stop is always said, as an alert; the rest gives way to another note.
import { useEffect } from 'react'
import useSceneStore from '../stores/useSceneStore'
import useStore from '../stores/useStore'
import { announce, useNote } from '../lib/announce'
import { t, useLanguage } from '../lib/words'

export default function SceneNote({ map }) {
  useLanguage()
  const status = useSceneStore((s) => s.status)
  const firstFrame = useSceneStore((s) => s.firstFrame)
  const missing = useStore((s) => s.mapError) // the home says it: nothing is drawn
  const other = useNote((s) => !!s.note)
  const stopped = status === 'stopped'
  const words = stopped ? t('The 3D world stopped on this device.')
    : status === 'lost' ? t('The 3D world is coming back…')
      : status === 'loading' && !firstFrame && !missing ? t('Drawing the world…') : null

  // Said from a region already on the page: one that arrives with its words may be missed.
  useEffect(() => { if (status === 'lost') announce(words) }, [status]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!map || !words || (other && !stopped)) return null
  return (
    <p className="note note-scene" data-part="SceneNote" role={stopped ? 'alert' : undefined}>
      {words}
      {stopped && (
        <button type="button" className="link" onClick={() => useSceneStore.getState().restart()}>{t('Start it again')}</button>
      )}
    </p>
  )
}
