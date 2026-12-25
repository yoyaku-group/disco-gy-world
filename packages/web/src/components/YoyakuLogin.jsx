import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { clearLoginProblem, getSession, initiateLogin, subscribeSession } from '../lib/discogsApi'

const PROBLEMS = {
  cancelled: 'You did not authorize the connection on Discogs. Nothing was saved.',
  expired: 'That sign-in took too long or was started in another browser. Please try again.',
  failed: 'Discogs did not answer. Please try again in a moment.',
}

// Discogs is the only sign-in this app has. A YOYAKU account would sign in on
// yoyaku.io: this site never asks for a password.
export default function YoyakuLogin({ onClose }) {
  const panelRef = useRef(null)
  const previouslyFocusedRef = useRef(null)

  // Modal a11y: Esc to close, focus first button on mount, restore focus on close
  useEffect(() => {
    previouslyFocusedRef.current = document.activeElement
    // Focus the first focusable element inside the panel
    const timer = setTimeout(() => {
      const firstBtn = panelRef.current?.querySelector('button, [href], input')
      if (firstBtn) firstBtn.focus()
    }, 50)
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose?.()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('keydown', onKeyDown)
      // Restore focus on unmount
      if (previouslyFocusedRef.current?.focus) {
        previouslyFocusedRef.current.focus()
      }
    }
  }, [onClose])

  const { ready, available, user, reconnect } = useSyncExternalStore(subscribeSession, getSession)
  const [problem, setProblem] = useState(() => getSession().problem)
  const [starting, setStarting] = useState(false)

  // What went wrong last time is said once: the next opening starts afresh
  useEffect(clearLoginProblem, [])

  const handleDiscogs = async () => {
    setStarting(true)
    setProblem(null)
    // On success the browser leaves for Discogs
    if (!(await initiateLogin())) {
      setStarting(false)
      setProblem('failed')
    }
  }

  let subtitle = 'Unlock your collection & recommendations'
  if (user && reconnect) subtitle = `Discogs no longer accepts the connection of ${user.discogs_username}. Please connect again.`
  else if (user) subtitle = `Signed in as ${user.discogs_username}`
  else if (ready && !available) subtitle = 'Sign-in is not available at the moment. Everything else is open.'

  return (
    <div className="yl-panel" ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="yl-login-title">
      <button className="yl-close" onClick={onClose} aria-label="Close login panel">&times;</button>

      <div className="yl-logo">
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
          <circle cx="16" cy="16" r="15" stroke="rgba(255,255,255,0.12)" strokeWidth="1"/>
          <circle cx="16" cy="16" r="11" stroke="rgba(255,255,255,0.07)" strokeWidth="1"/>
          <circle cx="16" cy="16" r="7" stroke="rgba(255,255,255,0.07)" strokeWidth="1"/>
          <circle cx="16" cy="16" r="3" stroke="rgba(255,255,255,0.1)" strokeWidth="1"/>
          <circle cx="16" cy="16" r="1.5" fill="rgba(255,255,255,0.3)"/>
        </svg>
      </div>

      <h2 id="yl-login-title" className="yl-title">Connect</h2>
      <p className="yl-subtitle">{subtitle}</p>
      {problem && <p className="yl-error" role="alert" style={{ marginBottom: 14 }}>{PROBLEMS[problem]}</p>}

      {available && (!user || reconnect) && (
        <button className="yl-btn yl-btn-discogs" onClick={handleDiscogs} disabled={starting}>
          <svg className="yl-btn-icon" viewBox="0 0 24 24" fill="currentColor">
            <circle cx="12" cy="12" r="11" opacity="0.15"/>
            <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.5"/>
            <circle cx="12" cy="12" r="5" fill="none" stroke="currentColor" strokeWidth="1.5"/>
            <circle cx="12" cy="12" r="2" fill="none" stroke="currentColor" strokeWidth="1.5"/>
            <circle cx="12" cy="12" r="0.8" fill="currentColor"/>
          </svg>
          Continue with Discogs
        </button>
      )}

      <div className="yl-footer">
        <a href="https://yoyaku.io/my-account/" target="_blank" rel="noopener noreferrer">
          Create YOYAKU account
        </a>
      </div>
    </div>
  )
}
