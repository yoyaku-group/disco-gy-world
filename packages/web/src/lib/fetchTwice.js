// A question the browser dropped is asked once more: Safari now and then loses one on a
// connection it had kept open, though nothing is wrong with the network or the server.
// For reading only: the same question twice changes nothing.
const SOON = 300

export default async function fetchTwice(path, options = {}) {
  try {
    return await fetch(path, options)
  } catch (error) {
    if (options.signal?.aborted || navigator.onLine === false) throw error
    await new Promise((done) => setTimeout(done, SOON))
    options.signal?.throwIfAborted()
    return fetch(path, options)
  }
}
