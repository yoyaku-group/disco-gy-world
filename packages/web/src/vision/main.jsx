import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Vision from './Vision'

const query = new URLSearchParams(location.search)
const raw = query.get('release_id')
const id = raw === null ? null : /^[1-9]\d{0,9}$/.test(raw) && Number(raw) < 2 ** 31 ? Number(raw) : -1
createRoot(document.getElementById('root')).render(
  <StrictMode><Vision releaseId={id} objectOnly={query.get('view') === 'object'} /></StrictMode>,
)
