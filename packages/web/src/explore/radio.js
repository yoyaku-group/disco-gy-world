// The original station and identity on disco.gy survive the move of the home page.
// The API resolves the URL from the same configuration as the shop catalogue.
let endpoint
const tokenKey = 'disco_gy_token_v1'
const anonKey = 'disco_gy_anon_v1'
let session

async function start() {
  const configuration = await fetch('/api/v1/radio', { cache: 'no-store' })
  if (!configuration.ok) throw Error()
  const address = new URL((await configuration.json()).endpoint)
  if (address.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(address.hostname)) throw Error()
  endpoint = address.href
  let anon
  try {
    anon = localStorage.getItem(anonKey)
    const previous = JSON.parse(localStorage.getItem(tokenKey))
    if (previous?.token && previous.origin === address.origin && previous.expires * 1000 > Date.now() + 60000) return previous
  } catch { /* private browsing */ }
  anon ||= crypto.randomUUID()
  const response = await fetch(endpoint + 'session?anon_id=' + encodeURIComponent(anon), { credentials: 'include' })
  if (!response.ok) throw Error()
  const result = await response.json()
  if (!result.token) throw Error()
  try {
    localStorage.setItem(anonKey, anon)
    localStorage.setItem(tokenKey, JSON.stringify({ ...result, origin: address.origin }))
  } catch { /* session only */ }
  return result
}

export async function radio(path, body, signal, retry = true) {
  session ||= start().catch((error) => { session = null; throw error })
  const { token } = await session
  const headers = { Authorization: 'Bearer ' + token }
  if (body) headers['Content-Type'] = 'application/json'
  const response = await fetch(endpoint + path, {
    method: body ? 'POST' : 'GET', body: JSON.stringify(body), headers, signal,
  })
  if (response.status === 401 && retry) {
    session = null
    try { localStorage.removeItem(tokenKey) } catch { /* session only */ }
    return radio(path, body, signal, false)
  }
  if (!response.ok) throw Error()
  return response.json()
}
