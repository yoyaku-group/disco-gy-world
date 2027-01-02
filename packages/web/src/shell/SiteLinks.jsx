// What every screen owes its visitor. Every page and sheet ends
// with it. In the Menu (`rows`) they are rows, and the language, which has a row
// of its own there, is left out.
// Props: rows. States: language of the page (changes the legal addresses and the switch).
import { langOf, t, useLanguage } from '../lib/words'

const SOURCE = 'https://github.com/yoyaku-group/disco-gy-world'

export default function SiteLinks({ rows = false }) {
  const [lang, setLang] = useLanguage()
  const prefix = lang === 'fr' ? '/fr' : ''
  const other = lang === 'fr' ? 'en' : 'fr'
  const said = (english) => ({ lang: langOf(english), children: t(english) })
  // In two parts: the narrowest screens show the first word only.
  const [source, code] = t('Source code').split(' ')
  const switchTo = !rows && (
    <button type="button" lang={other} onClick={() => setLang(other)}>
      {other === 'fr' ? 'Français' : 'English'}
    </button>
  )
  const licences = <a href="/third-party-licenses.html" {...said('Third-party licences')} />

  return (
    <nav className={rows ? 'site-rows' : 'site-links'} aria-label={t('About this site')} data-part="SiteLinks">
      <a href={`${prefix}/legal`} {...said('Legal')} />
      <a href={`${prefix}/privacy`} {...said('Privacy')} />
      <a href="/credits" {...said('Credits')} />
      <a href={SOURCE}>{rows ? t('Source code (AGPL-3.0)') : <span>{source}<span className="site-code"> {code}</span></span>}</a>
      {switchTo}
      {licences}
    </nav>
  )
}
