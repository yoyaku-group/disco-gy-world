// "Menu": walks, "Take me anywhere", listening, this site. The
// links of the site follow as rows (Page). Props: page. States: preview on, install
// offered, no touch screen (Keyboard).
import useStore from '../stores/useStore'
import usePlayerStore from '../stores/usePlayerStore'
import useShopStore from '../stores/useShopStore'
import useDevice from '../hooks/useDevice'
import useInstall, { install } from '../components/useInstall'
import { langOf, t, useLanguage } from '../lib/words'
import WalkList from '../panels/WalkList'
import { takeMeAnywhere } from './actions'

const Row = ({ label, value, onClick }) => (
  <li>
    <button type="button" className="row" data-key={label} onClick={onClick}>
      <span lang={langOf(label)}>{t(label)}</span>
      {value !== undefined && <em className="soft">{value}</em>}
    </button>
  </li>
)

export default function MenuPage() {
  const [lang, setLang] = useLanguage()
  const openPage = useStore((s) => s.openPage)
  const kept = usePlayerStore((s) => s.kept.length)
  const auto = usePlayerStore((s) => s.auto)
  const answer = usePlayerStore((s) => s.youtube)
  const preview = useShopStore((s) => s.mode === 'preview')
  const offered = useInstall((s) => !!s.offer)
  const { layout, touch } = useDevice()
  const youtube = answer === 'yes' ? 'Allowed' : answer === 'no' ? 'Refused' : 'Not asked yet'

  return (
    <div data-part="MenuPage">
      <p className="soft page-sub">Explore genres, editions and the years that connect them.</p>
      {preview && (
        <p className="menu-preview">
          Shop preview is on for this device{' '}
          <button type="button" className="link" onClick={() => useShopStore.getState().setPreview(null)}>Leave</button>
        </p>
      )}
      <WalkList />
      <ul className="rows">
        <Row label="Take me anywhere" onClick={takeMeAnywhere} />
        <li><a className="row" href="/time.html" lang={langOf('All years, full screen')}>{t('All years, full screen')}</a></li>
      </ul>
      <h2>Listening</h2>
      <label className="row">
        <input type="checkbox" checked={auto} onChange={(e) => usePlayerStore.getState().setAuto(e.target.checked)} />
        <span>Go on to the next record automatically</span>
      </label>
      <ul className="rows">
        <Row label="Kept records" value={kept} onClick={() => openPage({ name: 'kept' })} />
        <Row label="YouTube choice" value={<span lang={langOf(youtube)}>{t(youtube)}</span>} onClick={() => usePlayerStore.getState().ask(null)} />
      </ul>
      <h2>This site</h2>
      <ul className="rows">
        {offered && <Row label="Put Disco World on your home screen" onClick={install} />}
        <Row label="Français / English" value={lang === 'fr' ? 'Français' : 'English'} onClick={() => setLang(lang === 'fr' ? 'en' : 'fr')} />
        {(layout === 'computer' || !touch) && <Row label="Keyboard" value="?" onClick={() => openPage({ name: 'keys' })} />}
      </ul>
    </div>
  )
}
