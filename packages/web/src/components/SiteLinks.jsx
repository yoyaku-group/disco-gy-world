import useStore from '../stores/useStore'

/** What every screen owes its visitor. Above the player there is room for three of them. */
export default function SiteLinks() {
  const music = useStore(s => !!s.currentTrack)
  const playerCollapsed = useStore(s => s.playerCollapsed)
  const place = music
    ? (playerCollapsed ? ' site-links--above-player-mini' : ' site-links--above-player')
    : ''

  return (
    <nav className={`site-links${place}`} aria-label="About this site">
      {!music && <a href="/genres">All genres</a>}
      <a href="/legal">Legal</a>
      <a href="/privacy">Privacy</a>
      {!music && <a href="/credits">Credits</a>}
      {!music && <a href="https://github.com/yoyaku-group/disco-gy-world">Source code</a>}
      {!music && <a href="/third-party-licenses.txt">Third-party licences</a>}
      <a href="#youtube-choice">YouTube choice</a>
    </nav>
  )
}
