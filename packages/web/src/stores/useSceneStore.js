// Owner: lot 4 (views3d). What the shell and the address need to know of the 3D world.
// Keep this file free of three.js: it is in the first download.
import { create } from 'zustand'

const useSceneStore = create((set) => ({
  status: 'loading', // 'loading' | 'ok' | 'lost' | 'stopped' | 'none' (no WebGL: flat map)
  firstFrame: false, // genres.json is asked after it
  middle: null, // { kind, id } of the place in the middle of the map
  earth: null, // { lat, lng, zoom } once the visitor moved the Earth, or from the address
  zoomBy: () => {}, // (factor) views3d gives the camera move
  move: () => {}, // (dx, dy) views3d gives the camera move
  restart: () => set({ status: 'loading', firstFrame: false }),
}))

export default useSceneStore
