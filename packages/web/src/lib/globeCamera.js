// Owner: lot 4 (views3d). What the Earth and the planet share: a camera around a globe.
import { GLOBE_FOV, clamp, globeCamera, panGlobe, unit } from './mapMath'

/** Points the camera so that the drawing agrees with projectGlobe(). */
export function aimGlobe(camera, state, focus, { width, height }) {
  const { distance } = globeCamera(state, height)
  camera.fov = GLOBE_FOV
  camera.aspect = width / height
  camera.near = Math.max(1, distance - 110)
  camera.far = distance + 200
  camera.setViewOffset(width, height, width / 2 - focus.x, height / 2 - focus.y, width, height)
  camera.position.set(...unit(state.lat, state.lng).map((v) => v * distance))
  camera.up.set(0, 1, 0)
  camera.lookAt(0, 0, 0)
  camera.updateProjectionMatrix()
}

export const globeMoves = (bounds) => ({
  pan: panGlobe,
  zoom: (state, factor) => ({ ...state, r: clamp(state.r * factor, ...bounds()) }),
})

/** Places on the side that is seen and near the screen. */
export const onScreen = (point, { width, height }) =>
  point.front && point.x > -20 && point.x < width + 20 && point.y > 0 && point.y < height + 20
