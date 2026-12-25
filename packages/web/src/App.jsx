import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { checkSession, fetchWantlistIds, finishLogin, getSession, subscribeSession } from './lib/discogsApi'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls, AdaptiveDpr, Preload } from '@react-three/drei'
import * as THREE from 'three'
import useStore from './stores/useStore'
// import useAudioStore from './stores/useAudioStore' // Disabled — soundscape system off
import useIsMobile from './hooks/useIsMobile'
import useUrlState from './hooks/useUrlState'
import GenreWorld from './components/GenreWorld'
import GenrePanel from './components/GenrePanel'
import Timeline from './components/Timeline'
import FilterBar from './components/FilterBar'
import Header from './components/Header'
import Stars from './components/Stars'
import ReleaseParticles from './components/ReleaseParticles'
import MusicPlayer from './components/MusicPlayer'
import ExploreButton from './components/ExploreButton'
import ShortcutHelp from './components/ShortcutHelp'
import Onboarding from './components/Onboarding'
const EarthGlobe = lazy(() => import('./components/EarthGlobe'))
const GenrePlanet = lazy(() => import('./components/GenrePlanet'))

// The site works without the parts below. One that cannot be downloaded (weak
// network, or Safari when the visitor leaves the page) is left out: its error
// would replace the whole site by the error message. Broken code still does.
const optional = load => lazy(() => load().catch((error) => {
  if (!/dynamically imported module|module script failed/i.test(error?.message)) throw error
  console.warn('[DiscoWorld] Left out, could not be downloaded:', error)
  return { default: () => null }
}))

// Bloom + postprocessing stack — desktop-only, lazy-loaded to keep the
// 397 KB gzip chunk out of mobile first-paint (audit AGENT-E).
const AudioReactiveBloom = optional(() => import('./components/AudioReactiveBloom'))
// Phase 3 components — lazy-loaded. None of these are needed until the user
// has interacted for 2min or completes onboarding → saves ~250KB off the
// initial index chunk (pulls d3/maath/icon helpers). See perf audit.
const CollectionPassport = optional(() => import('./components/CollectionPassport'))
const TasteTopology = optional(() => import('./components/TasteTopology'))
const RecommendationPanel = optional(() => import('./components/RecommendationPanel'))
const DriftMode = optional(() => import('./components/DriftMode'))
const DigPathPanel = optional(() => import('./components/DigPathPanel'))
// LabelConstellationOverlay + ArtistThreadPanel are statically imported by
// GenreWorld.jsx so lazy() in App has no effect — they're already in the
// r3f chunk. Regular import.
import { LabelConstellationOverlay } from './components/LabelConstellation'
import { ArtistThreadPanel } from './components/ArtistThread'
import ViewTransition from './components/ViewTransition'
import ViewSwitch from './components/ViewSwitch'
import CityPanel from './components/CityPanel'
import Minimap from './components/Minimap'
import LayerControls from './components/LayerControls'
// import StrudelPlayer from './components/StrudelPlayer' // Disabled — needs polish, see ROADMAP
import InstallPrompt from './components/InstallPrompt'
import SiteLinks from './components/SiteLinks'
import { pathFromUrl } from './lib/pathSerializer'
import { canDraw } from './lib/webgl'
import ErrorBoundary from './components/ErrorBoundary'
// import { setBiome, stopSoundscape } from './lib/soundscape' // Disabled — soundscape system off

function LoadingScreen() {
  return (
    <div className="loading-screen">
      <div className="title">DiscoWorld</div>
      <div className="subtitle">non-linear musical exploration</div>
      <div style={{ display: 'flex', gap: 24, marginTop: 16, opacity: 0.3, fontSize: 12, fontFamily: "'JetBrains Mono', monospace" }}>
        <span>4.8M releases</span>
        <span>166 genres</span>
        <span>607 styles</span>
        <span>50 years</span>
      </div>
      <div className="loading-bar" style={{ marginTop: 24 }}>
        <div className="loading-bar-fill" />
      </div>
    </div>
  )
}

// Smooth camera fly-to that works WITH OrbitControls
function CameraAnimator({ controlsRef }) {
  const cameraTarget = useStore(s => s.cameraTarget)
  const { camera } = useThree()
  const animating = useRef(false)
  const targetPos = useRef(new THREE.Vector3())
  const targetLook = useRef(new THREE.Vector3())
  const progress = useRef(0)
  const startPos = useRef(new THREE.Vector3())
  const startLook = useRef(new THREE.Vector3())

  useEffect(() => {
    if (!cameraTarget) {
      animating.current = false
      return
    }
    const g = cameraTarget
    // Reset to default home position
    if (g._reset) {
      targetPos.current.set(0, 40, 60)
      targetLook.current.set(0, 0, 0)
    } else {
      const dist = Math.max(14, g.size * 5)
      // Camera offset: above and slightly angled
      const dx = g.x > 0 ? -1 : 1
      targetPos.current.set(
        g.x + dx * dist * 0.4,
        g.y + dist * 0.6,
        g.z + dist * 0.7
      )
      targetLook.current.set(g.x, g.y, g.z)
    }
    startPos.current.copy(camera.position)
    if (controlsRef.current) {
      startLook.current.copy(controlsRef.current.target)
    }
    progress.current = 0
    animating.current = true
  }, [cameraTarget, camera, controlsRef])

  useFrame((_, delta) => {
    if (!animating.current || !controlsRef.current) return

    progress.current = Math.min(1, progress.current + delta * 0.8)
    // Smooth ease-in-out
    const t = progress.current < 0.5
      ? 4 * progress.current * progress.current * progress.current
      : 1 - Math.pow(-2 * progress.current + 2, 3) / 2

    camera.position.lerpVectors(startPos.current, targetPos.current, t)
    controlsRef.current.target.lerpVectors(startLook.current, targetLook.current, t)
    controlsRef.current.update()

    if (progress.current >= 1) {
      animating.current = false
    }
  })

  return null
}

function Scene({ isMobile }) {
  const controlsRef = useRef()

  return (
    <>
      {/* Night Atlas palette (audit 2026-04-17, Agent C) — Stone 900 warm-black + horizon-match fog */}
      <color attach="background" args={['#1c1917']} />
      <fog attach="fog" args={['#1c1917', 180, 500]} />
      <ambientLight intensity={0.55} color="#a89888" />
      {/* Main overhead light — warm gold */}
      <pointLight position={[0, 50, 0]} intensity={0.8} color="#c4956a" />
      {/* Warm accent from side — terracotta */}
      <pointLight position={[30, 20, -30]} intensity={0.4} color="#a86b47" />
      {/* Rim light from behind camera — sand */}
      <directionalLight position={[0, 10, 60]} intensity={0.18} color="#d4a574" />
      {/* Low fill from below for depth — bronze */}
      <pointLight position={[0, -10, 0]} intensity={0.1} color="#2a1d15" />

      <Stars count={isMobile ? 500 : 3000} />
      <ReleaseParticles maxCount={isMobile ? 500 : undefined} />
      <GenreWorld />

      <OrbitControls
        ref={controlsRef}
        enableDamping
        dampingFactor={0.03}
        minDistance={5}
        maxDistance={120}
        maxPolarAngle={Math.PI * 0.85}
        target={[0, 0, 0]}
        rotateSpeed={0.7}
        zoomSpeed={0.8}
        touches={{
          ONE: THREE.TOUCH.ROTATE,
          TWO: THREE.TOUCH.DOLLY_PAN,
        }}
      />

      <CameraAnimator controlsRef={controlsRef} />
      {!isMobile && (
        <Suspense fallback={null}>
          <AudioReactiveBloom />
        </Suspense>
      )}

      <AdaptiveDpr pixelated />
      <Preload all />
    </>
  )
}

// Progressive disclosure: hide UI elements until onboarding advances
// Phase 1 (after genre select): 3D world + genre panel only
// Phase 2 (after 30s or 3 interactions): timeline, filter bar, view switch
// Phase 3 (after Discogs import or 2min): everything
function useProgressiveUI() {
  const step = useStore(s => s.onboardingStep)
  const interactions = useStore(s => s.onboardingInteractions)
  const advanceOnboarding = useStore(s => s.advanceOnboarding)
  const [minimapVisible, setMinimapVisible] = useState(step === 'complete')
  const [midUIVisible, setMidUIVisible] = useState(step === 'complete')
  const hasMoved = useRef(false)
  const prevGenreRef = useRef(null)

  // Sync visibility when step changes to 'complete'
  if (step === 'complete' && !minimapVisible) {
    setMinimapVisible(true)
  }
  if (step === 'complete' && !midUIVisible) {
    setMidUIVisible(true)
  }

  // Phase 2: show mid-tier UI after 30s or 3 interactions
  if (step !== 'vibe' && interactions >= 3 && !midUIVisible) {
    setMidUIVisible(true)
  }
  useEffect(() => {
    if (midUIVisible || step === 'vibe') return
    const timer = setTimeout(() => setMidUIVisible(true), 30 * 1000)
    return () => clearTimeout(timer)
  }, [step, interactions, midUIVisible])

  // Detect first manual camera movement to show minimap
  useEffect(() => {
    if (step === 'complete' || hasMoved.current) return
    const handler = (e) => {
      if (e.target?.closest('canvas') || e.target?.closest('.earth-globe-container')) {
        hasMoved.current = true
        setMinimapVisible(true)
      }
    }
    window.addEventListener('mousedown', handler)
    window.addEventListener('wheel', handler)
    window.addEventListener('touchstart', handler)
    return () => {
      window.removeEventListener('mousedown', handler)
      window.removeEventListener('wheel', handler)
      window.removeEventListener('touchstart', handler)
    }
  }, [step])

  // Track genre interactions for progressive disclosure
  useEffect(() => {
    if (step === 'complete') return
    const unsub = useStore.subscribe((state) => {
      if (state.activeGenre && state.activeGenre !== prevGenreRef.current) {
        prevGenreRef.current = state.activeGenre
        advanceOnboarding()
      }
    })
    return unsub
  }, [step, advanceOnboarding])

  const isFullUI = step === 'complete'
  const isVibe = step === 'vibe'

  return { isFullUI, isVibe, midUIVisible, minimapVisible }
}

export default function App() {
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState(null)

  // Without 3D there is no map, but every genre is also a plain page.
  const [no3d, setNo3d] = useState(() => (canDraw() ? null : 'missing'))
  useEffect(() => {
    // Heard on the window: for the canvas of every view, not for one that was just closed.
    const heard = {
      webglcontextcreationerror: () => setNo3d('missing'),
      webglcontextlost: () => setNo3d('stopped'),
      webglcontextrestored: () => setNo3d(null),
    }
    for (const [name, listener] of Object.entries(heard)) window.addEventListener(name, listener, true)
    return () => {
      for (const [name, listener] of Object.entries(heard)) window.removeEventListener(name, listener, true)
    }
  }, [])

  // Who is signed in, how the last sign-in ended, and the hearts that go with it
  useEffect(() => {
    let current = null
    const stop = subscribeSession(() => {
      const name = getSession().user?.discogs_username ?? null
      if (name === current) return
      current = name
      useStore.setState({ wantlistIds: {}, wantlistLoaded: false })
      if (!name) return
      fetchWantlistIds().then(ids => {
        if (ids && current === name) useStore.getState().setWantlistIds(ids)
      })
    })
    finishLogin().then(async problem => {
      const { available } = await checkSession()
      if (problem && available) useStore.getState().setShowYoyakuLogin(true)
    })
    return stop
  }, [])
  const setGenres = useStore(s => s.setGenres)
  const setReleases = useStore(s => s.setReleases)
  const setLinks = useStore(s => s.setLinks)
  const setCitiesData = useStore(s => s.setCitiesData)
  const setActiveGenre = useStore(s => s.setActiveGenre)
  const viewMode = useStore(s => s.viewMode)
  const { isFullUI, isVibe, midUIVisible, minimapVisible } = useProgressiveUI()
  const isMobile = useIsMobile()
  useUrlState()

  // Live region for screen reader announcements (genre changes, view switches)
  const [announcement, setAnnouncement] = useState('')
  useEffect(() => {
    const unsub = useStore.subscribe((state, prev) => {
      if (state.activeGenre && state.activeGenre !== prev.activeGenre) {
        setAnnouncement(`Now exploring ${state.activeGenre.name}, ${state.activeGenre.scene || 'electronic music'}`)
      }
      if (state.viewMode !== prev.viewMode) {
        setAnnouncement(`Switched to ${state.viewMode} view`)
      }
    })
    return unsub
  }, [])

  // Soundscape disabled — re-enable by uncommenting this block + imports at top
  // useEffect(() => {
  //   const unsub = useStore.subscribe((state, prev) => {
  //     if (state.activeGenre && state.activeGenre !== prev.activeGenre) {
  //       const biome = state.activeGenre.biome || 'unknown'
  //       setBiome(biome)
  //     }
  //     if (!state.activeGenre && prev.activeGenre) {
  //       stopSoundscape()
  //     }
  //   })
  //   return () => { unsub(); stopSoundscape() }
  // }, [])

  useEffect(() => {
    Promise.all([
      fetch('/data/world.json').then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      }),
      fetch('/data/cities.json').then(r => r.ok ? r.json() : { cities: [] }).catch(() => ({ cities: [] }))
    ])
      .then(([data, citiesJson]) => {
        setGenres(data.genres)
        setReleases(data.tracks)
        setLinks(data.links)
        setCitiesData(citiesJson.cities || [])
        setTimeout(() => setLoaded(true), 500)
      })
      .catch(err => setError(err.message || 'Failed to load data'))
  }, [setGenres, setReleases, setLinks, setCitiesData])

  // Load dig path from URL hash on startup
  useEffect(() => {
    if (!loaded) return
    const path = pathFromUrl()
    if (path) {
      useStore.getState().loadDigPath(path)
    }
  }, [loaded])

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e) => {
      // Ignore if user is typing in an input
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return

      const state = useStore.getState()

      switch (e.key) {
        case ' ':
          e.preventDefault()
          useStore.setState({ autoTour: !state.autoTour })
          break
        case 'Escape':
          useStore.setState({ activeGenre: null, cameraTarget: null, selectedCity: null, activeLabel: null, activeArtist: null })
          break
        case 'e':
        case 'r':
        case 'E':
        case 'R': {
          const { genres, year, setActiveGenre, setCameraTarget } = state
          const visible = genres.filter(g => g.year <= year)
          if (visible.length) {
            const random = visible[Math.floor(Math.random() * visible.length)]
            setActiveGenre(random)
            setCameraTarget(random)
          }
          break
        }
        case 'ArrowLeft': {
          e.preventDefault()
          const step = e.shiftKey ? 10 : 1
          useStore.setState({ year: Math.max(1960, state.year - step) })
          break
        }
        case 'ArrowRight': {
          e.preventDefault()
          const step = e.shiftKey ? 10 : 1
          useStore.setState({ year: Math.min(2026, state.year + step) })
          break
        }
        case 'g':
        case 'G': {
          const modes = ['genre', 'earth', 'planet']
          const idx = modes.indexOf(state.viewMode)
          useStore.setState({ viewMode: modes[(idx + 1) % modes.length] })
          break
        }
        case '1':
          useStore.setState({ viewMode: 'genre' })
          break
        case '2':
          useStore.setState({ viewMode: 'earth' })
          break
        case '3':
          useStore.setState({ viewMode: 'planet' })
          break
        case 'p':
        case 'P':
          // Toggle dig path recording mode
          if (state.digPathMode) {
            useStore.setState({ digPathMode: null })
          } else {
            useStore.setState({ digPathMode: 'record' })
          }
          break
        // '?' is handled by ShortcutHelp component
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  if (no3d === 'missing') return (
    <div className="loading-screen">
      <h1 className="title">DiscoWorld</h1>
      <p>This browser cannot draw the 3D world.</p>
      <a className="without-map" href="/genres">See all genres without the map</a>
      <SiteLinks />
    </div>
  )

  if (error) return (
    <div className="loading-screen">
      <div className="title">DiscoWorld</div>
      <div style={{ color: '#ff6b6b', marginTop: 16, fontSize: 14 }}>
        Failed to load: {error}
      </div>
      <button
        onClick={() => { setError(null); window.location.reload() }}
        style={{ marginTop: 16, padding: '8px 20px', background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 6, color: '#fff', cursor: 'pointer', fontSize: 13 }}
      >
        Retry
      </button>
      <SiteLinks />
    </div>
  )

  if (!loaded) return <LoadingScreen />

  return (
    <div aria-label="DiscoWorld — interactive music genre explorer">
      {/* Skip to content link for keyboard users */}
      <a
        href="#discoworld-main"
        className="skip-to-content"
      >
        Skip to content
      </a>

      {/* Live region for screen reader announcements */}
      <div aria-live="polite" aria-atomic="true" className="sr-only" role="status">
        {announcement}
      </div>

      <ViewTransition>
        {/* R3F Canvas — always mounted, hidden when not in genre view to preserve event handlers */}
        <div style={{ display: viewMode === 'genre' ? 'block' : 'none', position: 'absolute', inset: 0 }}>
          <ErrorBoundary name="Canvas">
            <Canvas
              camera={{ position: [0, 50, 85], fov: 50, near: 0.1, far: 500 }}
              onPointerMissed={() => setActiveGenre(null)}
              dpr={isMobile ? [1, 1.5] : [1, 1.75]}
              gl={{
                antialias: false,
                alpha: false,
                powerPreference: 'high-performance',
                stencil: false,
                depth: true,
                preserveDrawingBuffer: false,
              }}
              frameloop={viewMode === 'genre' ? 'always' : 'never'}
              onCreated={({ gl }) => {
                gl.domElement.addEventListener('webglcontextlost', (e) => {
                  e.preventDefault()
                  console.warn('WebGL context lost, attempting recovery...')
                })
              }}
            >
              <Suspense fallback={null}>
                <Scene isMobile={isMobile} />
              </Suspense>
            </Canvas>
          </ErrorBoundary>
        </div>
        <Suspense fallback={null}>
          {viewMode === 'earth' && (
            <ErrorBoundary name="EarthGlobe">
              <EarthGlobe paused={false} />
            </ErrorBoundary>
          )}
        </Suspense>
        <Suspense fallback={null}>
          {viewMode === 'planet' && (
            <ErrorBoundary name="GenrePlanet">
              <GenrePlanet paused={false} />
            </ErrorBoundary>
          )}
        </Suspense>
      </ViewTransition>

      {no3d === 'stopped' && (
        <div className="map-stopped" role="alert">
          <p>The 3D world stopped on this device.</p>
          <button onClick={() => window.location.reload()}>Start it again</button>
          <a className="without-map" href="/genres">See all genres without the map</a>
        </div>
      )}

      {/* Always visible */}
      <Header />
      <SiteLinks />
      {/* SR landmark — non-visual. Persistent h1 so heading hierarchy is
          satisfied after onboarding completes (the Welcome h1 disappears). */}
      <main id="discoworld-main" tabIndex={-1} style={{ position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: -1, width: 1, height: 1, overflow: 'hidden' }} aria-label="3D music explorer">
        <h1 style={{ position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap', border: 0 }}>
          DiscoWorld — Non-Linear Musical Exploration
        </h1>
      </main>
      <MusicPlayer />
      {/* <StrudelPlayer /> — Disabled, needs polish. See ROADMAP. */}
      <Onboarding />

      {/* Phase 1: visible right after genre select (3D world + genre panel) */}
      {!isVibe && viewMode === 'genre' && (
        <ErrorBoundary name="GenrePanel"><GenrePanel /></ErrorBoundary>
      )}
      {!isVibe && viewMode === 'earth' && (
        <ErrorBoundary name="CityPanel"><CityPanel /></ErrorBoundary>
      )}
      {!isVibe && <ExploreButton />}

      {/* Phase 2: visible after 30s or 3 interactions */}
      {midUIVisible && <ViewSwitch />}
      {midUIVisible && viewMode === 'genre' && <FilterBar />}
      {midUIVisible && viewMode === 'genre' && <Timeline />}
      {midUIVisible && !isMobile && <ShortcutHelp />}
      <Suspense fallback={null}>
        {midUIVisible && viewMode === 'genre' && <LabelConstellationOverlay />}
        {midUIVisible && viewMode === 'genre' && <ArtistThreadPanel />}

        {/* Phase 3: visible after full onboarding (2min or Discogs import) */}
        {isFullUI && <DriftMode />}
        {isFullUI && <LayerControls />}
        {isFullUI && <CollectionPassport />}
        {isFullUI && <TasteTopology />}
        {isFullUI && <RecommendationPanel />}

        {/* DigPath: only show panel when already in record/playback mode */}
        {isFullUI && viewMode === 'genre' && <DigPathPanel />}
      </Suspense>

      {/* Minimap: hidden on mobile (too small to be useful) */}
      {minimapVisible && !isMobile && <Minimap />}

      {/* PWA install prompt + offline indicator */}
      <InstallPrompt />
    </div>
  )
}
