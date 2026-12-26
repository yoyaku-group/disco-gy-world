// A question that got no answer for a passing reason is asked again by itself. For reading
// only: the same question twice changes nothing.
// - The browser dropped it: Safari now and then loses one on a connection it had kept
//   open, though nothing is wrong with the network or the server.
// - The server put it off (429): it takes so many at a time from one visitor.
// The first questions of a visit are already on their way: their answer is taken (first.js).
import { early } from '../first'

const SOON = 300
const WAITS = [1200, 2400]

const later = (ms, signal) => new Promise((done) => setTimeout(done, ms)).then(() => signal?.throwIfAborted())

async function ask(path, options) {
  try {
    return await (early(path, options.signal) ?? fetch(path, options))
  } catch (error) {
    if (options.signal?.aborted || navigator.onLine === false) throw error
    await later(SOON, options.signal)
    return fetch(path, options)
  }
}

export default async function patientFetch(path, options = {}) {
  for (const wait of WAITS) {
    const response = await ask(path, options)
    if (response.status !== 429) return response
    await later(wait, options.signal)
  }
  return ask(path, options)
}
