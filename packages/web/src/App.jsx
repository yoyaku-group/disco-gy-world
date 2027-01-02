// The frame: map, top bar, content (home, stop or page), bottom
// bar. A strip or a bar is a row of the grid, never a layer over a page.
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import useStore, { titleOfPage } from './stores/useStore'
import useShopStore from './stores/useShopStore'
import useSceneStore from './stores/useSceneStore'
import useDevice from './hooks/useDevice'
import { useUrlState } from './hooks/useUrlState'
import afterPaint from './lib/afterPaint'
import optional from './lib/optional'
import { t, useLanguage } from './lib/words'
import ErrorBoundary from './components/ErrorBoundary'
import InstallPrompt from './components/InstallPrompt'
import TopBar from './shell/TopBar'
import BottomBar from './shell/BottomBar'
import HomePanel from './shell/HomePanel'
import FlatMap from './shell/FlatMap'
import MapButtons from './shell/MapButtons'
import Stop from './shell/Stop'
import Page from './shell/Page'
import Note from './shell/Note'
import SceneNote from './shell/SceneNote'
import useFreeArea from './shell/useFreeArea'
import { mapMissing } from './lib/mapFailed'
import useKeys from './shell/useKeys'
import useKeepPlace from './shell/useKeepPlace'
import useNeverLost from './shell/useNeverLost'
import PlayerStrip from './player/PlayerStrip'
import YouTubeChoice from './player/YouTubeChoice'

// The 3D code comes after the text and the first button are on screen. It brings a style
// sheet, and Safari keeps the whole page blank while one is on its way.
const WorldCanvas = optional(
  () => new Promise(afterPaint).then(() => import('./components/WorldCanvas')),
  () => { useSceneStore.setState({ status: 'none' }); mapMissing() },
)

const TOO_SLOW = 30_000

/** What is read at start, and what waits until it is wanted. */
function useLoading() {
  const view = useStore((s) => s.view)
  const status = useSceneStore((s) => s.status)
  const firstFrame = useSceneStore((s) => s.firstFrame)

  useEffect(() => { useStore.getState().loadMap() }, [])
  useEffect(() => useShopStore.getState().start(), [])
  useEffect(() => { if (view === 'earth') useStore.getState().loadCities() }, [view])
  // genres.json: after the first 3D frame, at the first tap or key, or at once without 3D.
  useEffect(() => {
    const load = () => useStore.getState().loadDetails()
    if (firstFrame || status === 'none' || status === 'stopped') load()
    window.addEventListener('pointerdown', load, { once: true })
    window.addEventListener('keydown', load, { once: true })
    return () => {
      window.removeEventListener('pointerdown', load)
      window.removeEventListener('keydown', load)
    }
  }, [firstFrame, status])
}

/** A world that has drawn nothing after half a minute on screen gives way to the flat map. */
function useTooSlow(waiting) {
  useEffect(() => {
    if (!waiting) return
    let seen = 0
    const timer = setInterval(() => {
      if (document.visibilityState === 'hidden') return
      seen += 1000
      if (seen >= TOO_SLOW) useSceneStore.setState({ status: 'stopped' })
    }, 1000)
    return () => clearInterval(timer)
  }, [waiting])
}

/** A screen that opens, or comes back, takes the focus to its title. */
function useScreenFocus(screen) {
  const last = useRef(screen)
  useLayoutEffect(() => {
    if (last.current === screen) return
    last.current = screen
    const content = document.getElementById('content')
    const active = document.activeElement
    // The field of the search, or a control that stayed, keeps it.
    if (content.contains(active) && active !== content) return
    content.querySelector('h1')?.focus({ preventScroll: true })
  }, [screen])
}

export default function App() {
  const [lang] = useLanguage()
  useEffect(() => { document.documentElement.lang = lang }, [lang])
  const { layout } = useDevice()
  const view = useStore((s) => s.view)
  const stop = useStore((s) => s.stop)
  const page = useStore((s) => s.page)
  const title = useStore((s) => (s.page ? titleOfPage(s) : s.stop?.title))
  const status = useSceneStore((s) => s.status)
  const firstFrame = useSceneStore((s) => s.firstFrame)
  // Without the data of the map there is no world to draw, and none to wait for.
  const mapError = useStore((s) => s.mapError)
  const layer = page ? 'page' : stop ? 'stop' : 'map'
  const screen = page ? `page:${page.name}:${page.id ?? ''}` : stop ? `stop:${stop.kind}:${stop.id}` : 'map'
  const flat = status === 'none' || status === 'stopped'
  const computer = layout === 'computer'
  // A very small window has no map; a world already drawn stays, hidden, for the way back.
  const [drawn, setDrawn] = useState(false)
  const map3d = !flat && (layout !== 'small' || drawn)
  if (map3d && !drawn) setDrawn(true)
  const free = useFreeArea(layout, layer, stop?.id, flat)
  const stripOnTop = layer === 'stop' && !computer && layout !== 'small'

  useUrlState()
  useLoading()
  useKeys()
  useKeepPlace()
  useNeverLost()
  useScreenFocus(screen)
  useTooSlow(map3d && !mapError && status === 'loading' && !firstFrame)

  useEffect(() => {
    document.title = title === 'Disco World' ? title
      : title ? `${title}, Disco World` : t('Disco World: a map of electronic music')
  }, [title, lang])

  const skip = (event) => {
    // Not an address: the history holds screens only.
    event.preventDefault()
    document.getElementById('content').focus()
  }

  return (
    <div className="app" data-layout={layout} data-layer={layer} data-view={view} data-flat={flat || undefined}>
      <a className="skip" href="#content" onClick={skip}>{t('Skip the map')}</a>
      <div className="app-map" inert={layer !== 'map' && !computer}>
        {map3d && <Suspense fallback={null}><WorldCanvas free={free} /></Suspense>}
        {flat && computer && layer !== 'map' && <FlatMap still />}
      </div>
      {computer && layer !== 'map' && map3d && <MapButtons zoomOnly />}
      <header className="app-top" data-covers="top">
        <TopBar />
        {stripOnTop && <PlayerStrip />}
      </header>
      <main className="app-content" id="content" tabIndex={-1}>
        <ErrorBoundary key={screen} name={layer}>
          {page ? <Page /> : stop ? <Stop key={screen} />
            : <HomePanel flat={flat} small={layout === 'small'} />}
        </ErrorBoundary>
      </main>
      <footer className="app-bottom" data-covers={computer ? undefined : 'bottom'}>
        {!stripOnTop && <PlayerStrip />}
        {(layer !== 'stop' || computer) && <BottomBar />}
      </footer>
      <div className="notes">
        <Note />
        <SceneNote map={layer === 'map' && !mapError} />
      </div>
      <InstallPrompt />
      <YouTubeChoice />
    </div>
  )
}
