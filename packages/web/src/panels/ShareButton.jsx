// "Share": the sheet of the phone, else the link is copied ("Link copied"). Genres and
// records leave for their plain pages (/genre/slug, /record/sku), walks as /#path=.
// Props: target ({ kind, id, title }). States: ready, copied, not copied; nothing at
// all when there is no address to give.
import { useRef } from 'react'
import { t, useLanguage } from '../lib/words'
import useStore from '../stores/useStore'
import { clearNote, note, useNote } from '../lib/announce'
import { Icon } from './parts'
import { resolveWalk } from './walks'
import { addressFor } from './links'

const COPIED = 'Link copied'
const NOT_COPIED = 'The link was not copied.'

/**
 * The browsers inside Instagram and Facebook on Android have no sheet to share with, and
 * refuse navigator.clipboard. The older command still copies there.
 */
function copyBySelection(text) {
  const focused = document.activeElement
  const field = document.createElement('textarea')
  field.value = text
  field.readOnly = true // a phone opens no keyboard
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
  document.body.append(field)
  field.focus({ preventScroll: true }) // select() alone does not everywhere
  field.select()
  const copied = document.execCommand?.('copy')
  field.remove()
  focused?.focus?.({ preventScroll: true })
  return !!copied
}

let leaves
function say(text) {
  note(text)
  clearTimeout(leaves)
  leaves = setTimeout(() => { if (useNote.getState().note?.text === text) clearNote() }, 3000)
}

export default function ShareButton({ target }) {
  const [lang] = useLanguage()
  const busy = useRef(false)
  const sku = useStore((s) => s.sku)
  const isWalk = target.kind === 'walk'
  const details = useStore((s) => (isWalk ? s.details : null))
  const map = useStore((s) => (isWalk ? s.map : null))
  const cities = useStore((s) => (isWalk ? s.cities : null))
  const trail = useStore((s) => (isWalk ? s.trail : null))
  const walk = isWalk ? resolveWalk({ id: target.id }, { details, map, cities, trail }) : null
  const url = addressFor(target, { sku, walk, lang })
  if (!url) return null

  const share = async () => {
    if (busy.current) return
    busy.current = true
    try {
      if (navigator.share) {
        try {
          await navigator.share({ title: target.title ? `${target.title}, Disco World` : 'Disco World', url })
          return
        } catch (error) {
          if (error?.name === 'AbortError') return // the visitor closed the sheet
        }
      }
      try {
        await navigator.clipboard.writeText(url)
        say(t(COPIED))
      } catch {
        say(t(copyBySelection(url) ? COPIED : NOT_COPIED))
      }
    } finally {
      busy.current = false
    }
  }

  return (
    <button type="button" className="link share" data-part="ShareButton" data-kind={target.kind} onClick={share}>
      <Icon name="share" />
      <span className="share-word">{isWalk ? t('Share this walk') : t('Share')}</span>
    </button>
  )
}
