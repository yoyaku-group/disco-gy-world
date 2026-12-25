import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import useStore from '../stores/useStore'
import {
  deleteMyData, getSession, logout, logoutEverywhere, subscribeSession,
} from '../lib/discogsApi'
import './AccountControl.css'

const FAILED = 'That did not work. Please try again in a moment.'

/**
 * The visitor's place in the header: a Login button, or their Discogs name with
 * the ways to leave. Nothing at all when the server offers no sign-in.
 */
export default function AccountControl() {
  const { available, user, reconnect } = useSyncExternalStore(subscribeSession, getSession)
  const setShowYoyakuLogin = useStore(s => s.setShowYoyakuLogin)
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const rootRef = useRef(null)

  const close = () => {
    setOpen(false)
    setConfirming(false)
    setMessage(null)
  }

  // Escape or a click elsewhere closes the menu
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e) => { if (e.key === 'Escape') close() }
    const onPointerDown = (e) => { if (!rootRef.current?.contains(e.target)) close() }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open])

  const run = async (action, done) => {
    setBusy(true)
    setMessage(null)
    const ok = await action()
    setBusy(false)
    if (ok && !done) close()
    else if (ok) setMessage(done)
    else setMessage(getSession().user ? FAILED : 'Your session has ended. Please sign in again to do this.')
  }

  const actions = confirming ? (
    <>
      <p>
        This deletes your account on this site, its sessions, and our copy of your
        collection and wantlist. Your Discogs account does not change.
      </p>
      {/* Cancel first: a double tap on "Delete my data" must not confirm it */}
      <button disabled={busy} onClick={() => setConfirming(false)} autoFocus>Cancel</button>
      <button className="account-danger account-confirm" disabled={busy}
        onClick={() => run(deleteMyData, 'Your data has been deleted.')}>
        Yes, delete my data
      </button>
    </>
  ) : (
    <>
      {reconnect && available && (
        <button disabled={busy} onClick={() => { close(); setShowYoyakuLogin(true) }}>
          Connect Discogs again
        </button>
      )}
      <button disabled={busy} onClick={() => run(logout)}>Sign out</button>
      <button disabled={busy} onClick={() => run(logoutEverywhere)}>Sign out everywhere</button>
      <button className="account-danger" disabled={busy} onClick={() => setConfirming(true)}>
        Delete my data
      </button>
    </>
  )

  return (
    <div className="account" ref={rootRef}>
      {user && (
        <button className="account-button account-name" aria-expanded={open}
          aria-label={`Account: ${user.discogs_username}`} title={user.discogs_username}
          onClick={() => (open ? close() : setOpen(true))}>
          {user.discogs_username}
        </button>
      )}
      {!user && available && (
        <button className="account-button" title="Connect your Discogs account"
          onClick={() => { close(); setShowYoyakuLogin(true) }}>
          Login
        </button>
      )}
      {open && (
        <div className="account-menu" role="group" aria-label="Your account">
          {user && <strong>{user.discogs_username}</strong>}
          {user && actions}
          {message && <p role="status">{message}</p>}
          {!user && <button onClick={close}>Close</button>}
        </div>
      )}
    </div>
  )
}
