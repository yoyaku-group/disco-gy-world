// The countries as Discogs writes them, in the language of the visitor. "US" and "UK" are its own;
// what is no country ("UK & Europe", "Scandinavia") stays as it is.
const OWN = { US: 'US', UK: 'GB', Russia: 'RU', Turkey: 'TR', 'Czech Republic': 'CZ', 'Hong Kong': 'HK', Macedonia: 'MK' }
let codes = null

function codeOf(name) {
  if (!codes) {
    codes = { ...OWN }
    const english = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' })
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
    // Without UK, EU and the like, which are names for something else.
    for (const a of letters) for (const b of letters) {
      const said = !['UK', 'EU', 'EZ', 'UN'].includes(a + b) && english.of(a + b)
      if (said && !(said in codes)) codes[said] = a + b
    }
  }
  return codes[name]
}

export function countryName(name, lang) {
  if (lang === 'en') return name
  try {
    const code = codeOf(name)
    return (code && new Intl.DisplayNames([lang], { type: 'region' }).of(code)) || name
  } catch {
    return name // an old browser
  }
}
