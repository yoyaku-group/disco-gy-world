// The small lists kept on this device. A browser that refuses to
// store, or whose room is full, keeps them for this page only.
const memory = new Map() // what could not be written

/** The list under `key`, with only its valid entries; damaged content counts as empty. */
export function readList(key, valid = () => true) {
  if (memory.has(key)) return memory.get(key)
  try {
    const list = JSON.parse(localStorage.getItem(key))
    return Array.isArray(list) ? list.filter(valid) : []
  } catch {
    return []
  }
}

export function writeList(key, list) {
  try {
    localStorage.setItem(key, JSON.stringify(list))
    memory.delete(key)
  } catch {
    memory.set(key, list)
  }
  return list
}
