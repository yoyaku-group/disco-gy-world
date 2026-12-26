// Owner: lot 3 (player). The controls of the lock screen, of the headphones and of
// the car. A call pauses by itself: the browser pauses the <audio> element.

const session = () => (typeof navigator !== 'undefined' ? navigator.mediaSession : undefined)

/** Title, artists and cover of the record that plays. */
export function describe({ title = '', artists = [], image } = {}) {
  if (!session() || !window.MediaMetadata) return
  session().metadata = new window.MediaMetadata({
    title,
    artist: artists.join(', '),
    artwork: image?.thumb ? [{ src: image.thumb }] : [],
  })
}

/** { play, pause, previoustrack, nexttrack, stop }: one that the browser does not know is left out. */
export function controls(actions) {
  for (const [name, run] of Object.entries(actions)) {
    try { session()?.setActionHandler(name, run) } catch { /* not on this browser */ }
  }
}

/** 'playing' | 'paused' | 'none' */
export function told(state) {
  if (!session()) return
  session().playbackState = state
  if (state === 'none') session().metadata = null
}
