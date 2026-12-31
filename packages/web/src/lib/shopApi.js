// The routes of the contract under /api/shop and /api/search.
//
// Each call ends in one of three ways, never in a thrown error:
//   { outcome: 'answer', data }      the route answered
//   { outcome: 'refused', status }   it answered no (4xx)
//   { outcome: 'silent', reason }    'timeout' | 'network' | 'server' (5xx) | 'unreadable'
// Only a cancellation by the caller's `signal` rejects, with an AbortError.

import patientFetch from './patientFetch'

export const LIMIT = 6000

export async function ask(path, { signal, limit = LIMIT } = {}) {
  signal?.throwIfAborted()
  const given = new AbortController()
  let late = false
  const timer = setTimeout(() => { late = true; given.abort() }, limit)
  const cancel = () => given.abort()
  signal?.addEventListener('abort', cancel)
  try {
    const response = await patientFetch(path, { signal: given.signal })
    if (response.status >= 500) return { outcome: 'silent', reason: 'server' }
    if (!response.ok) return { outcome: 'refused', status: response.status }
    try {
      return { outcome: 'answer', data: await response.json() }
    } catch (error) {
      if (given.signal.aborted) throw error
      return { outcome: 'silent', reason: 'unreadable' }
    }
  } catch {
    signal?.throwIfAborted()
    return { outcome: 'silent', reason: late ? 'timeout' : 'network' }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}

const query = (params) => {
  const text = new URLSearchParams(
    Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== ''),
  ).toString()
  return text ? `?${text}` : ''
}

export const shopApi = {
  /** `now`: the site first asks the shop where its switch stands, which may take a moment. */
  status: ({ now, ...options } = {}) => ask(`/api/shop/status${now ? '?now=1' : ''}`, options),
  genres: (options) => ask('/api/shop/genres', options),
  inStock: ({ genre, q, state, sort, limit, cursor } = {}, options) =>
    ask(`/api/shop/in-stock${query({ genre, q, state, sort, limit, cursor })}`, options),
  record: (sku, options) => ask(`/api/shop/record/${encodeURIComponent(sku)}`, options),
  records: (skus, options) => ask(`/api/shop/records?${skus.map((sku) => `sku=${encodeURIComponent(sku)}`).join('&')}`, options),
  live: (ids, options) => ask(`/api/shop/live?ids=${ids.map(Number).join(',')}`, options),
  vinyl: (sku, options) => ask(`/api/shop/vinyl/${encodeURIComponent(sku)}`, options),
  tracks: (sku, options) => ask(`/api/shop/tracks/${encodeURIComponent(sku)}`, options),
  search: (q, options) => ask(`/api/search${query({ q })}`, options),
}
