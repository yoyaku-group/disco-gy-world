import process from 'node:process'
import { mergeConfig } from 'vite'
import base from '../vite.config.js'

// For a visitor with the cookie `no-network` nothing arrives, not even for the service
// worker; with `stuck-data` the data files start to arrive and never end.
const stuckData = {
  name: 'stuck-data',
  enforce: 'pre', // before the plugin of vite.config.js that answers for the map
  configurePreviewServer(server) {
    server.middlewares.use((request, response, next) => {
      if (request.headers.cookie?.includes('no-network')) return request.socket.destroy()
      if (!request.url.startsWith('/data/') || !request.headers.cookie?.includes('stuck-data')) return next()
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      response.write('{')
    })
  },
}

// Same site as `vite preview`, with the API port chosen by the test run.
export default mergeConfig(base, {
  plugins: [stuckData],
  preview: {
    proxy: { '/api': `http://127.0.0.1:${process.env.E2E_API_PORT || 8787}` },
  },
})
