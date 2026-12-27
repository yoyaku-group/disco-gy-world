// Price and buttons of the record in front.
// Props: record. States: every purchase state ([+ Basket],
// [In basket], Buy, "Checking stock", leaving, price changed, just sold, refused, no answer,
// basket full, sent before; reserve, preorder, soon, sold out, held, hidden, silent,
// listening here). The buttons are updated, never replaced.
import { useEffect, useLayoutEffect, useRef } from 'react'
import useStore from '../stores/useStore'
import useShopStore, { MOST } from '../stores/useShopStore'
import { amount, langOf, t, useLanguage } from '../lib/words'
import { Out } from './icons'
import { inLanguage } from './offer'
import PriceLine from './PriceLine'
import Sent from './Sent'
import useOnline from './useOnline'
import useView from './useView'
import useSettle from './useSettle'

/** A sentence about buying, marked as French when it is shown in French. */
export function Say({ as = 'span', english, values, ...props }) {
  const Tag = as
  return <Tag lang={langOf(english)} {...props}>{t(english, values)}</Tag>
}

/** What the row of a record that cannot be bought here says: bold, small, link. */
function rowOf(record, view, online, lang) {
  const href = inLanguage(record.url, lang)
  const see = { link: 'See it on yoyaku.io', href }
  const later = () => (view.price
    ? { small: '{price}, French VAT included', values: { price: amount(view.price) } }
    : { small: 'No price yet' })
  switch (view.kind) {
    case 'off': return { bold: record.has_audio ? 'Listening here' : null, small: 'Price and stock are on yoyaku.io', ...see }
    case 'silent': return { bold: 'No price right now', small: online ? 'The shop is not answering' : 'You are offline', ...see }
    case 'reserve': return { bold: 'To reserve', ...later(), link: 'Reserve on yoyaku.io', href }
    case 'preorder': return { bold: 'Pre-order', ...later(), link: 'Pre-order on yoyaku.io', href }
    case 'soon': return { bold: 'Coming soon', small: 'Not out yet', ...see }
    case 'sold_out': return { bold: 'Sold out', small: 'It may come back', ...see }
    default:
      if (view.reason === 'held') return { bold: 'Held right now', small: 'Every copy is in somebody’s order', ...see }
      if (view.reason === 'hidden') {
        // Its page may be gone too: the door of the shop.
        return { bold: 'Not available right now', small: 'The shop does not show it today', link: 'Open yoyaku.io', href: inLanguage(new URL('/', record.url || 'https://yoyaku.io/').href, lang) }
      }
      return { bold: 'Not available right now', small: 'Its page may say more', ...see }
  }
}

/**
 * The notice about a purchase that stands, when what it says is still true. A record
 * already sent once is not said to have never been sent.
 */
function noticeOf(notice, view, sent) {
  if (!notice) return null
  if (notice.kind === 'gone' && view.kind !== 'buy' && view.kind !== 'silent') {
    return view.kind === 'sold_out'
      ? { title: 'Just sold.', text: sent ? 'It went while you were here. Nothing was sent this time.' : 'It went while you were here. Nothing was sent.', takes: true }
      : { title: 'It cannot be bought right now.', text: sent ? 'Nothing was sent this time.' : 'Nothing was sent.', takes: true }
  }
  if (notice.kind === 'failed' && view.kind === 'silent') {
    return { title: 'The shop did not answer.', text: sent ? 'Nothing was sent this time. The price comes back here as soon as it does.' : 'Nothing was sent. The price comes back here as soon as it does.', takes: true }
  }
  if (notice.kind === 'price' && view.kind === 'buy' && view.price.amount_minor !== notice.was.amount_minor) {
    return { title: 'The price has changed:', text: sent ? '{new} instead of {old}. Nothing was sent this time.' : '{new} instead of {old}. Nothing was sent yet.', values: { new: amount(view.price), old: amount(notice.was) } }
  }
  if (notice.kind === 'full' && view.kind === 'buy') {
    return { title: 'Your basket is full.', text: 'It holds 20 records. Send them, or take one out.' }
  }
  return null
}

export default function RecordDock({ record }) {
  const [lang] = useLanguage()
  const view = useView(record)
  const online = useOnline()
  const notice = useShopStore((s) => (s.notice?.sku === record.sku && (s.notice.kind !== 'full' || s.basket.length >= MOST) ? s.notice : null))
  const checking = useShopStore((s) => s.checking && s.target === record.sku)
  const slow = useShopStore((s) => s.slow)
  const leaving = useShopStore((s) => s.leaving)
  const settling = useShopStore((s) => s.settling)
  const kept = useShopStore((s) => s.basket.some((l) => l.id === record.id))
  const sent = useShopStore((s) => s.sent.find((x) => x.id === record.id)?.at)
  const shown = noticeOf(notice, view, sent)
  useSettle(record.sku, view.price?.amount_minor)

  // Focus never falls on nothing: a notice that replaces Buy takes it, and so does
  // the title of the place when a button leaves without a word.
  const root = useRef(null)
  const message = useRef(null)
  const had = useRef(false)
  const pressed = useRef(false) // Buy was tapped and no answer has been shown yet
  useLayoutEffect(() => {
    if (!shown) return
    const lost = !document.activeElement || document.activeElement === document.body
    if (shown.takes && (pressed.current || lost || root.current.contains(document.activeElement))) {
      message.current?.focus({ preventScroll: true })
    }
    pressed.current = false
  }, [shown?.title]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (had.current && document.activeElement === document.body) {
      document.querySelector('.stop-head h1')?.focus({ preventScroll: true })
    }
  }, [view.kind])

  const buy = () => {
    pressed.current = true
    useShopStore.getState().buy(record)
  }
  const basket = () => (kept
    ? useStore.getState().openPage({ name: 'basket' })
    : useShopStore.getState().add(record))

  const label = checking
    ? (leaving ? 'Opening yoyaku.io' : slow ? 'Still checking' : 'Checking stock')
    : notice?.kind === 'price' && shown ? 'Buy at {price}' : 'Buy'
  const row = view.kind === 'buy' || view.kind === 'wait' ? null : rowOf(record, view, online, lang)

  return (
    <div
      className="record-dock"
      data-part="RecordDock"
      data-state={view.kind}
      ref={root}
      onFocus={() => { had.current = true }}
      onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) had.current = false }}
    >
      {shown && (
        <p
          key={shown.title}
          ref={message}
          className="notice warn"
          {...(shown.takes ? { tabIndex: -1 } : { role: 'alert' })}
        >
          <Say as="b" english={shown.title} />{' '}
          <Say english={shown.text} values={shown.values} />
        </p>
      )}
      {/* Also once it is sold: the copy that went may be the one this visitor ordered. */}
      {view.kind !== 'wait' && !shown && sent && <p className="notice done"><Sent at={sent} /></p>}
      {view.kind === 'wait' && <div className="deal deal-wait" aria-hidden="true" />}
      {view.kind === 'buy' && (
        <>
          <div className="cost">
            <b className="price">{amount(view.price)}</b>
            <PriceLine />
          </div>
          <div className="deal">
            <button type="button" className="btn btn-outline add" onClick={basket}>
              <Say english={kept ? 'In basket' : '+ Basket'} />
            </button>
            <button type="button" className="btn btn-way buy" aria-disabled={checking || settling || undefined} onClick={buy}>
              <Say as="b" english={label} values={{ price: amount(view.price) }} />
              <Say as="small" english="You pay on yoyaku.io" />
            </button>
          </div>
        </>
      )}
      {row && (
        <div className="deal deal-state">
          <div>
            {row.bold && <Say as="b" english={row.bold} />}
            <Say as="small" english={row.small} values={row.values} />
          </div>
          <a className="shop-link" href={row.href}>
            <Say english={row.link} />
            <Out />
          </a>
        </div>
      )}
    </div>
  )
}
