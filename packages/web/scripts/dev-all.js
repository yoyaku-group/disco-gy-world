// npm run dev:all. Ports: E2E_WEB_PORT (5173), E2E_API_PORT (8787), E2E_SHOP_PORT (8788).
// Open the address it prints: "visitor.localhost" shows what a visitor sees.
import { spawn } from 'node:child_process'
import process from 'node:process'
import { stack } from './stack.js'

const web = Number(process.env.E2E_WEB_PORT || 5173)
const api = Number(process.env.E2E_API_PORT || 8787)
const shop = Number(process.env.E2E_SHOP_PORT || 8788)
const servers = stack({
  web, api, shop, site: ['--host', '127.0.0.1', '--port', String(web), '--strictPort'],
})

const children = servers.map(({ name, command, args, cwd, env }) => {
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: 'inherit' })
  child.on('exit', (code) => stop(name, code ?? 0))
  return child
})

let stopping = false
function stop(name, code) {
  if (stopping) return
  stopping = true
  if (name) console.error(`[dev:all] ${name} stopped (${code}): stopping the others`)
  children.forEach((child) => child.kill('SIGTERM'))
  process.exitCode = code
}
process.on('SIGINT', () => stop(null, 0))
process.on('SIGTERM', () => stop(null, 0))
// `npm run` does not pass every signal on: stop as well when the parent is gone.
const parent = process.ppid
setInterval(() => { if (process.ppid !== parent) stop(null, 0) }, 500).unref()

console.log(`[dev:all] site http://visitor.localhost:${web}  pretend shop http://localhost:${shop}`)
