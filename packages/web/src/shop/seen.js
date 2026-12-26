// Owner: lot 2 (shop). The records that have arrived during this visit, so that a list
// opened as a row does not ask for them again, and so that an id of the shop can be
// turned into its reference.
const bySku = new Map()
const skus = new Map()

export function seen(records) {
  for (const record of records) {
    if (record.id !== undefined) skus.set(record.id, record.sku)
    // A basket line holds less than a record: it never replaces one.
    if (record.genres) bySku.set(record.sku, record)
  }
}

export const recordOf = (sku) => bySku.get(sku) ?? null
export const skuOf = (id) => skus.get(id) ?? null
export const forgetSeen = () => { bySku.clear(); skus.clear() }
