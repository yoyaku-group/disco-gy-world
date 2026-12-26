// The focus never falls on nothing: when the
// control that has it leaves the page ("Try again", "Close the player", a heart), the
// title nearest to where it stood takes it. An open place has its own, finer rule
// (useHeldFocus).
import { useEffect } from 'react'

export default function useNeverLost() {
  useEffect(() => {
    let last = null // { control, parents } what has the focus, and where it stands
    const came = ({ target }) => {
      const parents = []
      for (let at = target.parentElement; at; at = at.parentElement) parents.push(at)
      last = { control: target, parents }
    }
    // Left by the visitor: nothing to give back.
    const left = ({ target, relatedTarget }) => {
      if (!relatedTarget) queueMicrotask(() => { if (target.isConnected && last?.control === target) last = null })
    }
    let waiting = 0
    const look = () => {
      if (!last || last.control.isConnected || waiting) return
      const { parents } = last
      // The screen may still give it to a control of its own.
      waiting = requestAnimationFrame(() => {
        waiting = 0
        last = null
        const active = document.activeElement
        if (active && active !== document.body) return
        const near = parents.find((el) => el.isConnected && el.querySelector('h1, h2, h3'))
        const title = near?.querySelector('h1, h2, h3')
        if (!title) return
        if (!title.hasAttribute('tabindex')) title.tabIndex = -1
        title.focus({ preventScroll: true })
      })
    }
    const watcher = new MutationObserver(look)
    watcher.observe(document.querySelector('.app'), { childList: true, subtree: true })
    document.addEventListener('focusin', came)
    document.addEventListener('focusout', left)
    return () => {
      cancelAnimationFrame(waiting)
      watcher.disconnect()
      document.removeEventListener('focusin', came)
      document.removeEventListener('focusout', left)
    }
  }, [])
}
