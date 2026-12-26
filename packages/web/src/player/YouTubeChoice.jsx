import { useEffect, useRef } from 'react'
import useYouTube from './youtube'
import { day, langOf, linked, t, useLanguage } from '../lib/words'
import { CloseIcon } from './icons'
import './YouTubeChoice.css'

const ADDRESS = '#youtube-choice'
const WHAT = 'YouTube (Google) will receive your IP address and the video you play, and may store or read information on your device. YouTube uses this to play the video, measure use, prevent fraud and, depending on your settings, for advertising.'
const IF_NO = 'If you say no, YouTube videos do not play here. The rest of the map works.'
const TERMS = 'By playing, you accept the [YouTube Terms of Service] and our [Privacy page]. See also the [Google privacy policy].'
const CHANGE = 'You can change your choice at the bottom of every screen.'

/** The question about YouTube: before the first video, and behind every "YouTube choice" link. */
export default function YouTubeChoice() {
  useLanguage()
  const { answer, question, ask, close, choose } = useYouTube()
  const dialog = useRef(null)
  const asked = useRef(false)

  // The plain pages lead here too, with /#youtube-choice
  useEffect(() => {
    const open = () => { if (window.location.hash === ADDRESS) ask('choice') }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [ask])

  useEffect(() => {
    if (question) {
      asked.current = true
      if (!dialog.current.open) dialog.current.showModal()
      dialog.current.querySelector('h2').focus()
      return
    }
    dialog.current.close()
    // Asked by an address, not by a button of the page: the focus has nowhere to go back to.
    if (asked.current && document.activeElement === document.body) document.querySelector('h1[tabindex]')?.focus()
    asked.current = false
    if (window.location.hash === ADDRESS) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    }
  }, [question])

  const video = question === 'video'
  const title = video ? 'Play this video from YouTube?' : 'Play videos from YouTube?'
  const now = answer?.choice === 'yes' ? 'Your choice now: allowed, {date}.' : 'Your choice now: refused, {date}.'

  return (
    // Escape and a tap outside store nothing and play nothing.
    <dialog
      ref={dialog}
      className="youtube-choice"
      aria-labelledby="youtube-choice-title"
      onClose={close}
      onClick={(e) => { if (e.target === e.currentTarget) close() }}
      onKeyDown={(e) => e.stopPropagation()} // the keys of the map stay out of here
    >
      {question && (
        <div className="youtube-choice-sheet" lang={langOf(title)}>
          {!video && (
            <button type="button" className="youtube-choice-close" aria-label={t('Close')} onClick={close}>
              <CloseIcon />
            </button>
          )}
          <h2 id="youtube-choice-title" tabIndex={-1}>{t(title)}</h2>
          {!video && answer && <p className="soft">{t(now, { date: day(answer.at, { year: true }) })}</p>}
          <p>{t(WHAT)}</p>
          <p>{t(IF_NO)}</p>
          <p className="youtube-choice-terms soft">
            {linked(TERMS).map(({ text, href }) => (href ? <a key={text} href={href}>{text}</a> : text))}
          </p>
          <div className="youtube-choice-answers">
            <button type="button" className="btn btn-outline" onClick={() => choose('no')}>{t('No thanks')}</button>
            <button type="button" className="btn btn-outline" onClick={() => choose('yes')}>
              {t(video ? 'Allow and play' : 'Allow')}
            </button>
          </div>
          <p className="youtube-choice-terms soft">{t(CHANGE)}</p>
        </div>
      )}
    </dialog>
  )
}
