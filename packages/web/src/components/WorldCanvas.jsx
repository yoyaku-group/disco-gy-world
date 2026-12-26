// The one 3D scene: hills, lands or the Earth.
// Props: free ({ top, right, bottom, left }: pixels covered on each side; the camera
// centres in what is left). States (useSceneStore.status): loading, ok, lost,
// stopped, none.
import { useCallback, useEffect, useRef, useState } from 'react'
import './WorldCanvas.css'
import useStore from '../stores/useStore'
import useSceneStore from '../stores/useSceneStore'
import useSceneSlot from '../hooks/useSceneSlot'
import useDevice from '../hooks/useDevice'
import afterResize from '../lib/afterResize'
import { createStage } from '../lib/mapStage'
import { clearNote, note } from '../lib/announce'
import { langOf, t, useLanguage } from '../lib/words'
import { canDraw } from '../lib/webgl'
import Credit from './Credit'
import Timeline from './Timeline'

const VIEWS = {
  genres: () => import('./GenreWorld'),
  earth: () => import('./EarthGlobe'),
  planet: () => import('./GenrePlanet'),
}

/** The borders did not come: the sea and the cities stay, and they can be asked again. */
const mapFailed = (again) => note(t('The map did not load.'), { label: t('Try again'), run: () => { clearNote(); again() } })

async function loadCities() {
  if (!await useStore.getState().loadCities()) mapFailed(loadCities)
}

function Scene({ name, device, watch, credit, onMissing }) {
  useLanguage()
  const host = useRef(null)
  const canvas = useRef(null)
  const stage = useRef(null)
  const [ready, setReady] = useState(false)
  const latest = useRef(device)

  useEffect(() => {
    const [box, over] = [host.current, canvas.current]
    let dead = false
    let view = null
    let unwatch = null
    let waiting = null

    // A world that was drawn once can be drawn: a view that does not come (no network, a
    // file gone) says so and can be asked again. The others are still there.
    const fail = () => {
      if (dead) return
      if (useSceneStore.getState().firstFrame) mapFailed(onMissing)
      else useSceneStore.setState({ status: 'none' })
    }

    const make = async () => {
      const { default: createView } = await VIEWS[name]()
      if (dead) return
      if (name === 'earth') loadCities()
      view = createView({
        host: box,
        data: { map: useStore.getState().map },
        cities: () => useStore.getState().cities?.cities ?? [],
        redraw: () => stage.current?.redraw(),
        failed: mapFailed,
      })
      unwatch = watch(view.canvas)
      stage.current = createStage({
        name, view, host: box, canvas: over,
        device: latest.current,
        onFirstFrame: () => {
          // A context taken away before the first picture shows nothing: the scene is built again.
          if (view.canvas.getContext('webgl2')?.isContextLost()) return
          setReady(true)
          useSceneStore.setState({ status: 'ok', firstFrame: true })
        },
      })
      stage.current.frame(latest.current)
    }

    // A box without a size has nothing to draw in: wait until it has one.
    const whenSized = () => {
      if (!box.clientWidth || !box.clientHeight) return
      waiting?.()
      waiting = null
      make().catch(fail)
    }
    if (window.ResizeObserver) {
      waiting = afterResize([box], whenSized)
      whenSized()
    }

    return () => {
      dead = true
      waiting?.()
      // First stop watching: letting go of a context is not losing it.
      unwatch?.()
      stage.current?.destroy()
      stage.current = null
      view?.dispose()
    }
  }, [name, watch, onMissing])

  useEffect(() => {
    latest.current = device
    stage.current?.frame(device)
  }, [device])

  return (
    <div className="world-scene" data-view={name} data-ready={ready || undefined}>
      <div className="world-3d" ref={host} />
      <canvas ref={canvas} className="world-overlay" tabIndex={0} role="application" aria-label={t('Map')} lang={langOf('Map')} aria-describedby="map-keys" />
      <p id="map-keys" hidden>Arrows move the map. Plus and minus zoom. Enter opens the place in the middle.</p>
      {name === 'earth' && credit && <Credit />}
    </div>
  )
}

export default function WorldCanvas({ free }) {
  useLanguage()
  const view = useStore((s) => s.view)
  const map = useStore((s) => s.map)
  const { layout } = useDevice()
  const { slot, state, watch } = useSceneSlot(view)
  const [drawable] = useState(canDraw)
  const [tries, setTries] = useState(0)
  const again = useCallback(() => setTries((n) => n + 1), [])
  // In front of an open city on a phone the credit is in the heading of the place.
  const headed = useStore((s) => s.stop?.kind === 'city' && !s.page) && layout === 'portrait'
  const [device, setDevice] = useState({ layout, free })
  if (device.layout !== layout || device.free !== free) setDevice({ layout, free })

  useEffect(() => {
    if (!drawable) useSceneStore.setState({ status: 'none' })
  }, [drawable])

  // What the scene does is said on the map by the shell (SceneNote).
  useEffect(() => {
    if (state === 'lost') useSceneStore.setState({ status: 'lost' })
    else if (state === 'off') useSceneStore.setState({ status: 'stopped' })
  }, [state])

  return (
    <div data-part="WorldCanvas" data-state={state} style={{ '--free-top': `${free.top}px` }}>
      {drawable && slot && map && <Scene key={`${slot}:${tries}`} name={slot} device={device} watch={watch} credit={!headed} onMissing={again} />}
      <Timeline layout={layout} />
    </div>
  )
}
