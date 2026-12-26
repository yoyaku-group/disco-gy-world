// What is said to screen readers, and the one note on screen.
import { create } from 'zustand'
import { languageOf } from './words'

const regions = {}

function region(role) {
  if (!regions[role]?.isConnected) {
    const element = document.createElement('div')
    element.className = 'sr'
    element.setAttribute('role', role)
    element.setAttribute('aria-live', role === 'alert' ? 'assertive' : 'polite')
    document.body.appendChild(element)
    regions[role] = element
  }
  return regions[role]
}

// Both stand in the page from the start: a region that comes with its words is not read.
region('status')
region('alert')

/** Read `text` aloud; `alert` for money messages that do not have the focus. */
export function announce(text, { alert = false } = {}) {
  const element = region(alert ? 'alert' : 'status')
  element.lang = languageOf(text) // else a French sentence is read by an English voice
  // The same words twice must be heard twice.
  element.textContent = element.textContent === text ? `${text}\u00a0` : text
}

export const useNote = create(() => ({ note: null }))

const SHOWN_FOR = 6000
let leaving

/**
 * Show one note, with a button when `run` is given. It leaves when the screen changes,
 * and a note without a button after six seconds unless `stays` is set.
 */
export function note(text, { label, run, stays = false } = {}) {
  clearTimeout(leaving)
  useNote.setState({ note: { text, label, run } })
  if (!run && !stays) leaving = setTimeout(clearNote, SHOWN_FOR)
  announce(text)
}

export const clearNote = () => useNote.setState({ note: null })
