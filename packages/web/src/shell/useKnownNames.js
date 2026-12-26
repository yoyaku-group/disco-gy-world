// Owner: lot 1 (shell). The artists and labels that only our music data knows, for
// "Listening only": GET /api/search/unified, asked once the typing pauses.
import { useEffect, useState } from 'react'

const PAUSE = 250
const LIMIT = 6000
const NONE = { artists: [], labels: [] }

/** { status: 'loading'|'ok'|'failed', artists[], labels[] } */
export default function useKnownNames(q) {
  const [state, setState] = useState({ q: '' })

  useEffect(() => {
    if (!q) return
    const given = new AbortController()
    let limit
    const timer = setTimeout(async () => {
      limit = setTimeout(() => given.abort(), LIMIT)
      try {
        const response = await fetch(`/api/search/unified?q=${encodeURIComponent(q)}&limit=8`, { signal: given.signal })
        if (!response.ok) throw new Error(String(response.status))
        const data = await response.json()
        const names = (list) => (list ?? []).map((row) => row.name).filter(Boolean)
        setState({ q, status: 'ok', artists: names(data.artists), labels: names(data.labels) })
      } catch {
        if (!given.signal.aborted || limit) setState({ q, status: 'failed', ...NONE })
      }
    }, PAUSE)
    return () => {
      clearTimeout(timer)
      clearTimeout(limit)
      limit = null
      given.abort()
    }
  }, [q])

  return state.q === q ? state : { status: q ? 'loading' : 'ok', ...NONE }
}
