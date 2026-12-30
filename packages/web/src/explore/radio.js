// The original station and identity on disco.gy survive the move of the home page.
const endpoint = 'https://yoyaku.io/wp-json/yoyaku/v1/radio/'
const tokenKey = 'disco_gy_token_v1'
const anonKey = 'disco_gy_anon_v1'
let session

async function start() {
  let anon
  try {
    anon = localStorage.getItem(anonKey)
    const previous = JSON.parse(localStorage.getItem(tokenKey))
    if (previous?.token && previous.expires * 1000 > Date.now() + 60000) return previous
  } catch { /* private browsing */ }
  anon ||= crypto.randomUUID()
  const response = await fetch(endpoint + 'session?anon_id=' + encodeURIComponent(anon), { credentials: 'include' })
  if (!response.ok) throw Error()
  const result = await response.json()
  if (!result.token) throw Error()
  try {
    localStorage.setItem(anonKey, anon)
    localStorage.setItem(tokenKey, JSON.stringify(result))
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
