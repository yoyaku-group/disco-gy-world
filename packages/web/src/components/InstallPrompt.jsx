// Owner: lot 1 (shell). Offline note, and "Put DiscoWorld on your home screen" when
// the browser offers it (a row of the Menu).
// Props: none. States: offline, install offered. Says it with notes, draws nothing.
import { useEffect } from 'react'
import { clearNote, note, useNote } from '../lib/announce'
import { t } from '../lib/words'
import useInstall from './useInstall'

const OFFLINE = 'You are offline. The map and your basket stay here.'

export default function InstallPrompt() {
  useEffect(() => {
    const offline = () => note(t(OFFLINE), { stays: true })
    const online = () => { if (useNote.getState().note?.text === t(OFFLINE)) clearNote() }
    const offered = (event) => {
      event.preventDefault() // the offer waits in the Menu: nothing pops up over the map
      useInstall.setState({ offer: event })
    }
    const installed = () => useInstall.setState({ offer: null })
    const listened = { offline, online, beforeinstallprompt: offered, appinstalled: installed }
    for (const [kind, run] of Object.entries(listened)) window.addEventListener(kind, run)
    if (navigator.onLine === false) offline()
    return () => {
      for (const [kind, run] of Object.entries(listened)) window.removeEventListener(kind, run)
    }
  }, [])
  return null
}
