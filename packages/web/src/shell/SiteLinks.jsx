// Owner: lot 1 (shell). What every screen owes its visitor. Every page and sheet ends
// with it. In the Menu (`rows`) they are rows, and the language and the YouTube
// choice, which have rows of their own there, are left out.
// Props: rows. States: language of the page (changes the legal addresses and the switch).
import { langOf, t, useLanguage } from '../lib/words'
import usePlayerStore from '../stores/usePlayerStore'

const SOURCE = 'https://github.com/yoyaku-group/disco-gy-world'
// In two parts: the narrowest screens show the first word only.
const [SOURCE_WORD, CODE_WORD] = 'Source code'.split(' ')

export default function SiteLinks({ rows = false }) {
  const [lang, setLang] = useLanguage()
  const prefix = lang === 'fr' ? '/fr' : ''
  const other = lang === 'fr' ? 'en' : 'fr'
  const ask = (event) => {
    // The question opens in place: the address and the history stay as they are.
    event.preventDefault()
    usePlayerStore.getState().ask(null)
  }
  const said = (english) => ({ lang: langOf(english), children: t(english) })
  const switchTo = !rows && (
    <button type="button" lang={other} onClick={() => setLang(other)}>
      {other === 'fr' ? 'Français' : 'English'}
    </button>
  )
  const licences = <a href="/third-party-licenses.txt" {...said('Third-party licences')} />

  return (
    <nav className={rows ? 'site-rows' : 'site-links'} aria-label="About this site" data-part="SiteLinks">
      <a href={`${prefix}/legal`} {...said('Legal')} />
      <a href={`${prefix}/privacy`} {...said('Privacy')} />
      <a href="/credits">Credits</a>
      <a href={SOURCE}>{rows ? 'Source code (AGPL-3.0)' : <span>{SOURCE_WORD}<span className="site-code"> {CODE_WORD}</span></span>}</a>
      {/* In French the licences come before the way back to English. */}
      {lang === 'fr' ? <>{licences}{switchTo}</> : <>{switchTo}{licences}</>}
      {!rows && <a href="#youtube-choice" onClick={ask} {...said('YouTube choice')} />}
    </nav>
  )
}
