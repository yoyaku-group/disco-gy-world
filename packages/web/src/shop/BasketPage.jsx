// "Basket": live check on opening and before leaving.
// Props: page. States: empty, lines, gone, price changed, silent, sent before,
// taken out (Undo).
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import useStore from '../stores/useStore'
import useStickyRoom from '../hooks/useStickyRoom'
import useShopStore, { MOST, differs, watch } from '../stores/useShopStore'
import { announce } from '../lib/announce'
import { amount, count, langOf, t, useLanguage } from '../lib/words'
import Cover from './Cover'
import { Cross } from './icons'
import { viewOf, who, wordOf } from './offer'
import { openRecord } from './openRecord'
import PriceLine from './PriceLine'
import { Say } from './RecordDock'
import { useStopRecords } from './records'
import Sent from './Sent'
import useSettle from './useSettle'

const FRESH = 60_000 // an answer younger than this, when the basket opens, still counts

/**
 * Every line with its record (when it can be had), and what may be said about it: only
 * what the shop has just said, never the price a line was kept with, nor that of a list.
 */
function useLines() {
  const [since] = useState(() => performance.now() - FRESH)
  const basket = useShopStore((s) => s.basket)
  const sent = useShopStore((s) => s.sent)
  const offers = useShopStore((s) => s.offers)
  const health = useShopStore((s) => s.health)
  const mode = useShopStore((s) => s.mode)
  const ready = useShopStore((s) => s.ready)
  const failed = useShopStore((s) => s.failed)
  const skus = basket.map((l) => l.sku).join('\n')
  // A line keeps only what the basket needs: label, format and hill come with the record.
  const stop = useMemo(
    () => (skus ? { kind: 'list', id: 'basket', skus: skus.split('\n') } : null),
    [skus],
  )
  const { records } = useStopRecords(stop)
  return basket.map((line) => {
    const record = records.find((r) => r.sku === line.sku)
    const heard = offers[line.sku]?.at >= since ? offers[line.sku] : null
    return {
      line,
      record,
      records,
      view: viewOf({ sku: line.sku, ...heard }, { offers: {}, health, mode, ready, failed }),
      sent: sent.find((s) => s.id === line.id)?.at,
    }
  })
}

/** Ask the shop on opening, and keep these ids among those asked again after silence. */
function useOpeningCheck(ids) {
  const key = ids.join()
  const asked = useRef(new Set())
  useEffect(() => {
    if (!key) return
    const all = key.split(',').map(Number)
    const over = watch(all)
    if (all.some((id) => !asked.current.has(id))) useShopStore.getState().check(all)
    asked.current = new Set([...asked.current, ...all])
    return over
  }, [key])
}

function Line({ item, silent }) {
  const { line, record, records, view, sent } = item
  const out = !silent && view.kind !== 'buy' && view.kind !== 'off' && view.kind !== 'wait'
  const words = (
    <>
      <Cover record={record ?? line} />
      <span className="record-words">
        <b>{line.title}</b>
        <span>{who(line)}</span>
        {out
          ? (
            <small className="out">
              {sent && <span className="snt"><Sent at={sent} /> </span>}
              <Say english="{state}, not in your total" values={{ state: wordOf(view) }} />
            </small>
          )
          : <small className={sent ? 'snt' : undefined}>{sent ? <Sent at={sent} /> : [record?.labels?.[0], record?.format].filter(Boolean).join(' · ')}</small>}
        {view.kind === 'buy' && <em className="tag">{amount(view.price)}</em>}
      </span>
    </>
  )
  return (
    <li className={out ? 'line line-out' : 'line'} data-sku={line.sku}>
      {record
        ? <button type="button" className="line-open" onClick={() => openRecord(record, records)}>{words}</button>
        : <div className="line-open" tabIndex={-1}>{words}</div>}
      <button type="button" className="line-x" lang={langOf('Remove {title}')} aria-label={t('Remove {title}', { title: line.title })} onClick={() => useShopStore.getState().remove(line.sku)}>
        <Cross />
      </button>
    </li>
  )
}

/** "Taken out." [Undo] stands where the line, or the notice, was; `full` says why Undo did nothing. */
function TakenOut({ as: Tag, full, onUndo }) {
  const button = useRef(null)
  useEffect(() => {
    button.current.focus({ preventScroll: true })
    announce(t('Taken out.'))
  }, [])
  return (
    <Tag className={Tag === 'li' ? 'line taken' : 'notice done taken'}>
      <span><Say english="Taken out." />{full && <> <Say english="Your basket is full." /></>}</span>
      <button type="button" className="link" ref={button} onClick={onUndo}><Say english="Undo" /></button>
    </Tag>
  )
}

/** Sold or otherwise gone, among the lines that were never sent. */
function GoneNotice({ lines, stay }) {
  if (!lines.length) return null
  const sold = lines.every((l) => l.view.kind === 'sold_out')
  const n = lines.length
  const title = n === 1
    ? (sold ? 'One record has sold.' : 'One record cannot be bought right now.')
    : (sold ? '{n} records have sold.' : '{n} records cannot be bought right now.')
  return (
    <p className="notice warn" role="alert">
      <Say as="b" english={title} values={{ n: count(n) }} />{' '}
      {stay > 0 && <Say english={stay === 1 ? 'The other one is still here.' : 'The other {n} are still here.'} values={{ n: count(stay) }} />}
    </p>
  )
}

function SentNotice({ sent, all }) {
  const one = sent === 1
  if (all) {
    return (
      <div className="notice done">
        <p><Say as="b" english="You already left for yoyaku.io with this basket." /> <Say english="Ordered there? Then empty this basket." /></p>
        <button type="button" className="btn btn-outline" onClick={() => useShopStore.getState().empty()}>
          <Say english="Empty this basket" />
        </button>
      </div>
    )
  }
  return (
    <div className="notice done">
      <p>
        <Say as="b" english={one ? 'You left for yoyaku.io with 1 record.' : 'You left for yoyaku.io with {n} records.'} values={{ n: count(sent) }} />{' '}
        <Say english={one ? 'Ordered there? Take it out first.' : 'Ordered there? Take them out first.'} />
      </p>
      <button type="button" className="btn btn-outline" onClick={() => useShopStore.getState().takeOutSent()}>
        <Say english={one ? 'Take it out' : 'Take them out'} />
      </button>
    </div>
  )
}

/** The total and Buy stick to the bottom, unless they would hide the records (large text). */
function Foot({ children }) {
  const foot = useRef(null)
  const [flow, setFlow] = useState(false)
  useLayoutEffect(() => {
    const measure = () => setFlow(foot.current.offsetHeight > window.innerHeight * 0.4)
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  })
  useStickyRoom(() => foot.current)
  return <div className={flow ? 'basket-foot flow' : 'basket-foot'} ref={foot}>{children}</div>
}

const Abroad = (props) => <Say as="p" english="Other countries: taxes and delivery are settled at checkout." {...props} />

export default function BasketPage() {
  useLanguage()
  const lines = useLines()
  const taken = useShopStore((s) => s.taken)
  const silent = useShopStore((s) => s.health !== 'ok' || (s.failed && !s.ready)) // also when it never answered
  const off = useShopStore((s) => s.health === 'ok' && s.ready && s.mode === 'off')
  const checking = useShopStore((s) => s.checking && s.target === 'basket')
  const slow = useShopStore((s) => s.slow)
  const leaving = useShopStore((s) => s.leaving)
  const settling = useShopStore((s) => s.settling)
  const refused = useShopStore((s) => s.notice?.kind === 'changed')
  useOpeningCheck(lines.map((l) => l.line.id))

  const root = useRef(null)
  const restored = useRef(null)
  useLayoutEffect(() => {
    if (!restored.current) return
    // The words of the line, never its cross: once as they stand, and again when its record has come.
    const line = root.current.querySelector(`[data-sku="${CSS.escape(restored.current)}"] .line-open`)
    const free = document.activeElement === document.body
    if (free) line?.focus({ preventScroll: true })
    if (!free || line?.tagName === 'BUTTON') restored.current = null
  })
  const undo = () => {
    restored.current = taken.lines[0][1].sku
    useShopStore.getState().undo()
  }

  const toBuy = lines.filter((l) => l.view.kind === 'buy')
  const gone = silent || off ? [] : lines.filter((l) => !l.sent && !['buy', 'wait'].includes(l.view.kind))
  const sent = lines.filter((l) => l.sent)
  const waits = lines.some((l) => l.view.kind === 'wait')
  const changed = toBuy.filter((l) => differs(l.view.price, l.line.price))
  const total = toBuy.length && {
    amount_minor: toBuy.reduce((sum, l) => sum + l.view.price.amount_minor, 0),
    currency: toBuy[0].view.price.currency,
  }

  useSettle(lines.map((l) => l.line.id).join(), total ? total.amount_minor : null)

  const buy = () => useShopStore.getState().buyAll(new Map(toBuy.map((l) => [l.line.id, l.view.price])))
  const tryAgain = async () => {
    const result = await useShopStore.getState().check(lines.map((l) => l.line.id))
    if (result && !result.ok) announce(t('The shop is still not answering'))
  }

  const list = lines.map((item) => <Line key={item.line.id} item={item} silent={silent} />)
  const atLine = taken && !taken.top ? Math.min(taken.lines[0][0], list.length) : null
  const full = !!taken?.full && lines.length >= MOST
  if (atLine !== null) list.splice(atLine, 0, <TakenOut key="taken" as="li" full={full} onUndo={undo} />)
  const above = taken?.top
    ? <TakenOut as="p" full={full} onUndo={undo} />
    : sent.length > 0 && <SentNotice sent={sent.length} all={sent.length === lines.length} />

  let foot = null
  if (lines.length && silent) {
    foot = <button type="button" className="btn btn-outline wide" onClick={tryAgain}><Say english="Try again" /></button>
  } else if (lines.length && off) {
    foot = (
      <p className="foot-off">
        <Say as="b" english="Listening here" /> <Say as="small" english="Price and stock are on yoyaku.io" />
      </p>
    )
  } else if (total || waits) {
    const n = toBuy.length
    const label = waits || checking ? (leaving ? 'Opening yoyaku.io' : slow ? 'Still checking' : 'Checking stock')
      : changed.length ? 'Buy at {price}' : n === 1 ? 'Buy 1 record' : 'Buy {n} records'
    foot = (
      <>
        <div className="cost">
          <b className="price">{waits ? '\u00a0' : amount(total)}</b>
          <div className="fines">
            <PriceLine />
            <Abroad className="abroad-foot" />
          </div>
        </div>
        <button type="button" className="btn btn-way buy wide" aria-disabled={waits || checking || settling || undefined} onClick={waits ? undefined : buy}>
          <Say as="b" english={label} values={{ price: total ? amount(total) : '', n: count(n) }} />
          <Say as="small" english="You pay on yoyaku.io" />
        </button>
      </>
    )
  }

  return (
    <div className="basket" data-part="BasketPage" ref={root}>
      <div className="basket-body">
        {(!!total || waits) && !silent && !off && <Say as="p" className="sub" english="One tap takes it all to yoyaku.io" />}
        {silent && lines.length > 0 && <Say as="p" className="notice warn" role="alert" english="The shop is not answering. Your basket is kept on this device." />}
        {!waits && <GoneNotice lines={gone} stay={toBuy.length} />}
        {above}
        {changed.map((l) => (
          <p className="notice warn" role="alert" key={l.line.id} lang={langOf('{title} is now {new}. It was {old}. Nothing was sent yet.')}>
            {(() => {
              const values = { new: amount(l.view.price), old: amount(l.line.price) }
              const [before, after] = (l.sent
                ? t('{title} is now {new}. It was {old}. Nothing was sent this time.', values)
                : t('{title} is now {new}. It was {old}. Nothing was sent yet.', values)).split('{title}')
              return <Fragment>{before}<b>{l.line.title}</b>{after}</Fragment>
            })()}
          </p>
        ))}
        {/* The tap sent nothing, and no notice above says why: a line came back, or went after it was sent. */}
        {refused && !changed.length && !gone.length && <Say as="p" className="notice warn" english="Your basket has changed" />}
        {list.length > 0 && <ul className="lines">{list}</ul>}
        {lines.length > 0 && (
          <>
            {!silent && !off && <Abroad className="abroad-list soft" />}
            <Say as="p" className="after soft" english="Copies are not held while they sit in this basket. It holds 20 records at most." />
          </>
        )}
        {!lines.length && (
          <>
            <Say as="p" className="after" english="Nothing here yet. “+ Basket” beside Buy keeps a record while you walk on." />
            <button type="button" className="btn btn-outline" onClick={() => useStore.getState().openPage({ name: 'stock' })}>
              <Say english="See records in stock" />
            </button>
          </>
        )}
      </div>
      {foot && <Foot>{foot}</Foot>}
    </div>
  )
}
