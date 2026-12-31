import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Vision from './Vision'

const query = new URLSearchParams(location.search)
const raw = query.get('release_id')
// A master is a family of editions. Neither a master nor two conflicting
// release parameters are instructions to open the first record in the crate.
const ambiguous = query.has('master') || query.has('master_id') || query.getAll('release_id').length > 1
const id = ambiguous ? -1 : raw === null ? null :
  /^[1-9]\d{0,9}$/.test(raw) && Number(raw) < 2 ** 31 ? Number(raw) : -1
createRoot(document.getElementById('root')).render(
  <StrictMode><Vision releaseId={id} objectOnly={query.get('view') === 'object'} /></StrictMode>,
)
