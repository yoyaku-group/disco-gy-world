import { useEffect, useRef } from 'react'
import useYouTube from '../lib/youtube'
import './YouTubeChoice.css'

const ADDRESS = '#youtube-choice'

/** The question about YouTube: before the first video, and behind every "YouTube choice" link. */
export default function YouTubeChoice() {
  const { answer, question, ask, close, choose } = useYouTube()
  const dialog = useRef(null)

  // The plain pages lead here too, with /#youtube-choice
  useEffect(() => {
    const open = () => { if (window.location.hash === ADDRESS) ask('choice') }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [ask])

  useEffect(() => {
    if (question) {
      dialog.current.showModal()
      dialog.current.querySelector('h2').focus()
      return
    }
    dialog.current.close()
    if (window.location.hash === ADDRESS) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
    }
  }, [question])

  return (
    <dialog
      ref={dialog}
      className="youtube-choice"
      aria-labelledby="youtube-choice-title"
      onClose={close}
      onKeyDown={(e) => e.stopPropagation()} // the keys of the map stay out of here
    >
      {question && (
        <>
          <h2 id="youtube-choice-title" tabIndex={-1}>
            {question === 'video' ? 'Play this video from YouTube?' : 'Play videos from YouTube?'}
          </h2>
          {question === 'choice' && answer && (
            <p>
              Your choice now: {answer.choice === 'yes' ? 'allowed' : 'refused'},{' '}
              {new Date(answer.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.
            </p>
          )}
          <p>
            YouTube (Google) will receive your IP address and the video you play, and may store or read
            information on your device. YouTube uses this to play the video, measure use, prevent fraud and,
            depending on your settings, for advertising.
          </p>
          <p>If you say no, YouTube videos do not play here. The rest of the map works.</p>
          <p>
            By playing, you accept the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a> and
            our <a href="/privacy">Privacy page</a>. See also
            the <a href="https://policies.google.com/privacy">Google privacy policy</a>.
          </p>
          <div className="youtube-choice-answers">
            <button onClick={() => choose('no')}>No thanks</button>
            <button onClick={() => choose('yes')}>{question === 'video' ? 'Allow and play' : 'Allow'}</button>
          </div>
          <p>You can change your choice at the bottom of every screen.</p>
        </>
      )}
    </dialog>
  )
}
