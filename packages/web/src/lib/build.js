/** The number of this build: vite.config.js writes the same one in the page. */
export const BUILD = typeof __BUILD__ === 'undefined' ? 'dev' : __BUILD__ // eslint-disable-line no-undef

/** A file of the map, at an address of its own for each build. */
export const dataUrl = (name) => `/data/${name}.json?v=${BUILD}`
