// Owner: lot 1 (shell). Gestures that more than one control of the shell makes.
import { flushSync } from 'react-dom'
import useStore from '../stores/useStore'
import useShopStore from '../stores/useShopStore'
import { anywhere } from '../lib/mapData'

/** The field must take the focus inside the tap itself, or a phone keeps its keyboard closed. */
export function openSearch() {
  const { page, openPage } = useStore.getState()
  if (page?.name !== 'search') flushSync(() => openPage({ name: 'search' }))
  document.getElementById('search-field')?.focus()
}

/** "Take me anywhere": a place with records, at random, silent. */
export function takeMeAnywhere() {
  const slug = anywhere(useShopStore.getState().counts)
  if (slug) useStore.getState().open({ kind: 'genre', id: slug })
}

/** "Where next?" on the home panel: the end card of the last place of this visit. */
export function onward() {
  const { trail, open } = useStore.getState()
  const last = trail[trail.length - 1]
  // Past every record of the row: the store brings it back to the end card.
  if (last) open(last, { index: Number.MAX_SAFE_INTEGER })
}
