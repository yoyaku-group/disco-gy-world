// Owner: lot 1 (shell).
import { lazy } from 'react'

// For parts the page can do without. If one cannot be downloaded (network lost,
// or a deploy removed the old file), the page stays up and only this part is
// missing. `onMissing` lets the page say so. Any other error still surfaces.
const nothing = { default: () => null }

const optional = (load, onMissing) => lazy(() => load()
  .catch((error) => {
    // The last one: Safari, when the server answers a missing file with the page.
    if (!/dynamically imported module|module script failed|preload CSS|JavaScript MIME type/i.test(error?.message)) throw error
    console.warn('[DiscoWorld] Left out, could not be downloaded:', error)
    onMissing?.()
    return nothing
  }))

export default optional
