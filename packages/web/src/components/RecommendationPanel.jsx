import { useState, useEffect, useCallback, useSyncExternalStore } from 'react'
import useStore from '../stores/useStore'
import { fetchPersonalRecommendations, getSession, subscribeSession } from '../lib/discogsApi'

/** A release as the API gives it, in the words of the cards. The best match is 100%. */
function toCard(release, bestScore) {
  let styles = []
  try {
    styles = JSON.parse(release.styles || '[]')
  } catch {
    // no styles
  }
  return {
    id: release.discogs_id ?? release.id,
    title: release.title,
    artist: release.artist,
    label: release.label,
    year: release.year,
    similarity: bestScore > 0 ? release.score / bestScore : 0,
    youtube_id: release.youtube_url?.match(/[?&]v=([\w-]{11})/)?.[1] ?? null,
    genre: styles[0] || 'Electronic',
  }
}

const PROBLEMS = {
  401: 'Your session has ended. Please sign in again.',
  409: 'Discogs no longer accepts the connection of your account. Please connect it again.',
  429: 'Too many requests at the moment. Please try again in a minute.',
}

function ReleaseCard({ release, onPlay, onLabelClick, onArtistClick }) {
  const color = release.similarity >= 0.9 ? '#88eebb' : release.similarity >= 0.8 ? '#66ccff' : 'rgba(255,255,255,0.5)'

  return (
    <div style={{
      background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)',
      borderRadius: 10, padding: 12, cursor: 'pointer',
      transition: 'all 0.2s',
    }}
      onMouseEnter={e => {
        e.currentTarget.style.background = 'rgba(255,255,255,0.06)'
        e.currentTarget.style.borderColor = 'rgba(102,204,255,0.15)'
      }}
      onMouseLeave={e => {
        e.currentTarget.style.background = 'rgba(255,255,255,0.03)'
        e.currentTarget.style.borderColor = 'rgba(255,255,255,0.06)'
      }}
      onClick={() => onPlay(release)}
    >
      {/* Cover art placeholder */}
      <div style={{
        width: '100%', aspectRatio: '1', borderRadius: 6, marginBottom: 10,
        background: 'rgba(255,255,255,0.04)',
        border: '1px solid rgba(255,255,255,0.04)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 24, color: 'rgba(255,255,255,0.08)',
        position: 'relative', overflow: 'hidden',
      }}>
        <div style={{
          width: '60%', height: '60%', borderRadius: '50%',
          border: '2px solid rgba(255,255,255,0.06)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <div style={{
            width: '15%', height: '15%', borderRadius: '50%',
            background: 'rgba(255,255,255,0.08)',
          }} />
        </div>
        {/* Play indicator */}
        {release.youtube_id && (
          <div style={{
            position: 'absolute', bottom: 6, right: 6,
            width: 24, height: 24, borderRadius: '50%',
            background: 'rgba(102,204,255,0.15)', border: '1px solid rgba(102,204,255,0.25)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 10, color: '#66ccff',
          }}>
            &#9654;
          </div>
        )}
      </div>

      {/* Info */}
      <div style={{ fontSize: 12, fontWeight: 500, color: '#fff', marginBottom: 2, lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {release.title}
      </div>
      <div
        style={{ fontSize: 11, color: 'rgba(255,255,255,0.5)', marginBottom: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'pointer' }}
        onClick={(e) => { e.stopPropagation(); onArtistClick?.(release.artist) }}
        onMouseEnter={(e) => { e.target.style.color = '#4488ff' }}
        onMouseLeave={(e) => { e.target.style.color = 'rgba(255,255,255,0.5)' }}
      >
        {release.artist}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span
          style={{ fontSize: 10, color: 'rgba(255,255,255,0.3)', fontFamily: "'JetBrains Mono', monospace", cursor: 'pointer' }}
          onClick={(e) => { e.stopPropagation(); onLabelClick?.(release.label) }}
          onMouseEnter={(e) => { e.target.style.color = '#ffcc66' }}
          onMouseLeave={(e) => { e.target.style.color = 'rgba(255,255,255,0.3)' }}
        >
          {release.label} / {release.year}
        </span>
        <span style={{ fontSize: 10, fontWeight: 600, color, fontFamily: "'JetBrains Mono', monospace" }}>
          {Math.round(release.similarity * 100)}%
        </span>
      </div>

      {/* Genre tag */}
      <div style={{
        marginTop: 6, fontSize: 9, padding: '2px 6px', borderRadius: 3,
        background: 'rgba(102,204,255,0.06)', border: '1px solid rgba(102,204,255,0.1)',
        color: 'rgba(102,204,255,0.6)', display: 'inline-block',
        fontFamily: "'JetBrains Mono', monospace", textTransform: 'uppercase', letterSpacing: 0.5,
      }}>
        {release.genre}
      </div>

      {/* Future buttons (disabled for MVP) */}
      <div style={{ display: 'flex', gap: 4, marginTop: 8 }}>
        <button disabled style={{
          flex: 1, padding: '4px 0', borderRadius: 4, fontSize: 9,
          background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.04)',
          color: 'rgba(255,255,255,0.15)', cursor: 'not-allowed', fontFamily: 'inherit',
        }}>
          Already own
        </button>
        <button disabled style={{
          flex: 1, padding: '4px 0', borderRadius: 4, fontSize: 9,
          background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.04)',
          color: 'rgba(255,255,255,0.15)', cursor: 'not-allowed', fontFamily: 'inherit',
        }}>
          + Wantlist
        </button>
      </div>
    </div>
  )
}

export default function RecommendationPanel() {
  const recommendationsOpen = useStore(s => s.recommendationsOpen)
  const setRecommendationsOpen = useStore(s => s.setRecommendationsOpen)
  const setShowYoyakuLogin = useStore(s => s.setShowYoyakuLogin)
  const { available, user, reconnect } = useSyncExternalStore(subscribeSession, getSession)
  const username = user?.discogs_username
  const setCurrentTrack = useStore(s => s.setCurrentTrack)
  const setActiveLabel = useStore(s => s.setActiveLabel)
  const setActiveArtist = useStore(s => s.setActiveArtist)

  const [recommendations, setRecommendations] = useState([])
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState(null)
  const [hiddenGemsOnly, setHiddenGemsOnly] = useState(false)

  useEffect(() => {
    if (!recommendationsOpen || !username) return

    let cancelled = false
    // eslint-disable-next-line react-hooks/set-state-in-effect -- shows the loading state for the request started just below
    setLoading(true)

    fetchPersonalRecommendations()
      .then(data => {
        if (cancelled) return
        const found = data.recommendations || []
        setRecommendations(found.map(r => toCard(r, found[0].score)))
        setMessage(data.message || null)
      })
      .catch(err => {
        if (cancelled) return
        setRecommendations([])
        setMessage(PROBLEMS[err.status] || 'Recommendations are not available at the moment.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => { cancelled = true }
  }, [recommendationsOpen, username])

  const handlePlay = useCallback((release) => {
    if (release.youtube_id) {
      setCurrentTrack({
        artist: release.artist,
        title: release.title,
        youtubeId: release.youtube_id,
      })
    }
  }, [setCurrentTrack])

  if (!recommendationsOpen) return null

  const connectButton = available && (
    <button className="account-button" style={{ display: 'block', margin: '16px auto 0' }}
      onClick={() => { setRecommendationsOpen(false); setShowYoyakuLogin(true) }}>
      Continue with Discogs
    </button>
  )

  const own = username ? recommendations : []
  const filtered = hiddenGemsOnly ? own.filter(r => r.similarity < 0.85) : own

  return (
    <div
      onClick={() => setRecommendationsOpen(false)}
      style={{
        position: 'fixed', inset: 0, zIndex: 150,
        background: 'rgba(5,5,10,0.6)', backdropFilter: 'blur(4px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        animation: 'onboarding-fade-in 0.3s ease-out',
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          width: 680, maxWidth: 'calc(100vw - 32px)',
          maxHeight: 'calc(100vh - 64px)', overflowY: 'auto',
          background: 'rgba(12,12,25,0.85)', backdropFilter: 'blur(24px)',
          WebkitBackdropFilter: 'blur(24px)',
          border: '1px solid rgba(100,200,255,0.12)', borderRadius: 16,
          padding: '24px 20px',
          boxShadow: '0 8px 48px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.06)',
          animation: 'onboarding-card-in 0.4s ease-out',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 600, color: '#fff' }}>
              Recommendations
            </div>
            <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.3)', fontFamily: "'JetBrains Mono', monospace" }}>
              Based on your collection
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {/* Hidden gems toggle */}
            <label style={{
              display: 'flex', alignItems: 'center', gap: 6,
              fontSize: 11, color: 'rgba(255,255,255,0.4)', cursor: 'pointer',
              fontFamily: "'JetBrains Mono', monospace",
            }}>
              <input
                type="checkbox"
                checked={hiddenGemsOnly}
                onChange={e => setHiddenGemsOnly(e.target.checked)}
                style={{ accentColor: '#66ccff' }}
              />
              Hidden gems only
            </label>
            <button
              onClick={() => setRecommendationsOpen(false)}
              style={{
                background: 'none', border: 'none', color: 'rgba(255,255,255,0.4)',
                fontSize: 18, cursor: 'pointer', padding: '4px 8px',
              }}
            >
              x
            </button>
          </div>
        </div>

        {/* Loading state */}
        {loading && username && (
          <div style={{ textAlign: 'center', padding: '40px 0', color: 'rgba(255,255,255,0.3)', fontSize: 13 }}>
            Analyzing collection...
          </div>
        )}

        {/* Grid */}
        {!(loading && username) && (
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
            gap: 12,
          }}>
            {filtered.map(r => (
              <ReleaseCard key={r.id} release={r} onPlay={handlePlay} onLabelClick={setActiveLabel} onArtistClick={setActiveArtist} />
            ))}
          </div>
        )}

        {username && !loading && filtered.length === 0 && (
          <div role="status" style={{ textAlign: 'center', padding: '40px 0', color: 'rgba(255,255,255,0.6)', fontSize: 13 }}>
            {message || 'No recommendations found. Try adjusting filters.'}
            {reconnect && connectButton}
          </div>
        )}

        {!username && (
          <div style={{ textAlign: 'center', padding: '40px 0', color: 'rgba(255,255,255,0.6)', fontSize: 13 }}>
            {available
              ? 'Sign in with Discogs to see recommendations from your own collection.'
              : 'Personal recommendations are not available at the moment.'}
            {connectButton}
          </div>
        )}
      </div>
    </div>
  )
}
