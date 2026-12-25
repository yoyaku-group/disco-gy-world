import process from 'node:process'
import { mergeConfig } from 'vite'
import base from '../vite.config.js'

// For a visitor with the cookie `stuck-data` the data files start to arrive and never end.
const stuckData = {
  name: 'stuck-data',
  configurePreviewServer(server) {
    server.middlewares.use((request, response, next) => {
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
