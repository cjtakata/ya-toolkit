import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw, CalendarX } from 'lucide-react'
import usePullToRefresh from './usePullToRefresh.jsx'
import useSwipeBack from './useSwipeBack.js'
import Avatar from './Avatar.jsx'
import { weekdayOf, monthOf, dayOf, dateTitle, timeOf, shortTime, minutes, listOf } from './servicesFormat.js'

// Services tab (read-only, from Planning Center Services):
//   the list of upcoming (or the last 10 past) YA services, and a full page for one service with
//   Order and Team tabs. The page replaces the list inside this tab, so the
//   tab bar stays, and "< Services" goes back. Tapping someone on Team opens
//   their profile sheet like anywhere else in the app.
// Data: /api/meta?services=1 (or =past) and /api/meta?plan=<id> (api/_lib/services.js).

const SLIDE_MS = 340   // matches .services-pane's transition in index.css

async function getJson(url) {
  const r = await fetch(url)
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.error || "Couldn't load services from Planning Center.")
  return data
}

export default function ServicesTab({ active, serviceId, view = 'order', onOpenService, onBack, onView, onOpenPerson, onPullSearch, profileButton, currentUserId }) {
  // Upcoming | Past. Each list loads the first time it's shown, then stays.
  const [when, setWhen]   = useState('upcoming')
  const [lists, setLists] = useState({ upcoming: null, past: null })
  const [errs, setErrs]   = useState({ upcoming: '', past: '' })
  const loadList = useCallback((which, fresh = false) =>
    getJson(`/api/meta?services=${which === 'past' ? 'past' : '1'}${fresh ? '&fresh=1' : ''}`)
      .then(data => {
        setLists(prev => ({ ...prev, [which]: Array.isArray(data) ? data : [] }))
        setErrs(prev => ({ ...prev, [which]: '' }))
      })
      .catch(e => { setErrs(prev => ({ ...prev, [which]: e.message })); throw e }), [])
  useEffect(() => {
    if ((active || serviceId) && !lists[when] && !errs[when]) loadList(when).catch(() => {})
  }, [active, serviceId, when, lists, errs, loadList])

  // The page slides in from the right over the list, which eases a little to
  // the left, like an iPhone app; going back reverses it. The page stays
  // mounted until it has slid out. A link straight to a service opens it
  // without the slide. (No slide with Reduce Motion: index.css.)
  const [pageId, setPageId] = useState(serviceId)
  const [pushed, setPushed] = useState(!!serviceId)
  const leaving = useRef(null)
  useEffect(() => {
    clearTimeout(leaving.current)
    if (serviceId) {
      setPageId(serviceId)
      // Let the page draw off to the right first, then slide it in.
      const f = requestAnimationFrame(() => requestAnimationFrame(() => setPushed(true)))
      return () => cancelAnimationFrame(f)
    }
    setPushed(false)
    leaving.current = setTimeout(() => setPageId(null), SLIDE_MS)
    return () => clearTimeout(leaving.current)
  }, [serviceId])

  // Keep the leaving page on the tab it was showing while it slides out.
  const lastView = useRef(view)
  if (serviceId) lastView.current = view
  const pageView = serviceId ? view : lastView.current

  // Swipe right on the page to go back to the list (the tab-bar swipe skips
  // the page: data-no-swipe). Left on the page does nothing.
  const pageRef = useRef(null)
  const listRef = useRef(null)
  useSwipeBack({ pageRef, listRef, onBack, mounted: pageId, enabled: !!serviceId })

  const summary = [...(lists.upcoming || []), ...(lists.past || [])].find(s => s.id === pageId) || null

  return (
    <div className="services-stack">
      {/* The list stays mounted under the page so it keeps its scroll spot. */}
      <div ref={listRef} className={`services-pane services-list-pane${pushed ? ' pushed' : ''}`} aria-hidden={pushed || undefined}>
        <ServiceList when={when} onWhen={setWhen} list={lists[when]} error={errs[when]}
          onRetry={() => { setErrs(prev => ({ ...prev, [when]: '' })) }}
          onOpen={onOpenService} onPullRefresh={() => loadList(when, true)} onPullSearch={onPullSearch}
          profileButton={profileButton} />
      </div>
      {pageId && (
        <div ref={pageRef} data-no-swipe className={`services-pane services-page-pane${pushed && serviceId ? ' in' : ''}`}>
          <ServicePage key={pageId} id={pageId} summary={summary} view={pageView} onView={onView} onBack={onBack}
            onOpenPerson={onOpenPerson} onPullSearch={onPullSearch} profileButton={profileButton}
            currentUserId={currentUserId} />
        </div>
      )}
    </div>
  )
}

function ServiceList({ when, onWhen, list, error, onRetry, onOpen, onPullRefresh, onPullSearch, profileButton }) {
  const ptr = usePullToRefresh(onPullRefresh, onPullSearch)
  const past = when === 'past'
  return (
    <div className="home-scroll" ref={ptr.ref}>
      {ptr.indicator}
      <div className="home-inner">
        <header className="section-head page-head">
          <div>
            <h1 className="section-title">Services</h1>
            <span className="section-sub">{past ? 'The last 10 YA services' : 'Upcoming YA services'}</span>
          </div>
          {profileButton}
        </header>

        <div className="range-tabs services-when" role="tablist" aria-label="Which services">
          {[['upcoming', 'Upcoming'], ['past', 'Past']].map(([k, label]) => (
            <button key={k} role="tab" aria-selected={when === k} className={`range-tab${when === k ? ' active' : ''}`}
              onClick={() => onWhen(k)}>{label}</button>
          ))}
        </div>

        {error ? (
          <div className="home-error">
            {error}
            <button className="home-link" onClick={onRetry}><RefreshCw size={13} /> Try again</button>
          </div>
        ) : !list ? (
          <div className="home-empty home-empty-quiet"><div><span>Loading services…</span></div></div>
        ) : list.length === 0 ? (
          <div className="home-empty home-empty-quiet">
            <CalendarX size={18} /><div><span>{past ? 'No past YA services in Planning Center.' : 'No upcoming YA services in Planning Center yet.'}</span></div>
          </div>
        ) : (
          <div className="home-list service-list">
            {list.map(s => <ServiceRow key={s.id} s={s} past={past} onOpen={() => onOpen(s.id)} />)}
          </div>
        )}
      </div>
    </div>
  )
}

function ServiceRow({ s, past, onOpen }) {
  const sub = past
    ? (s.scheduled ? `${s.scheduled} served` : 'Nobody scheduled')
    : s.scheduled
    ? `${s.scheduled} scheduled${s.open ? ` · ${s.open} ${s.open === 1 ? 'spot' : 'spots'} open` : ''}`
    : s.open ? `Nobody scheduled · ${s.open} open` : 'Nobody scheduled yet'
  return (
    <button className="service-row" onClick={onOpen}>
      <span className="service-date" aria-hidden="true">
        <span className="service-date-mon">{monthOf(s.startsAt)}</span>
        <span className="service-date-day">{dayOf(s.startsAt)}</span>
      </span>
      <span className="service-row-main">
        <span className="service-row-title">{weekdayOf(s.startsAt)} · {timeOf(s.startsAt)}</span>
        <span className="service-row-sub">{s.title ? `${s.title} · ` : ''}{sub}</span>
      </span>
      {s.me ? (
        <span className={`service-chip ${s.me.confirmed || past ? 'chip-you' : 'chip-ask'}`}>You{s.me.positions.length ? ` · ${s.me.positions[0]}` : ''}</span>
      ) : s.open && !past ? (
        <span className="service-chip chip-ask">{s.open} open</span>
      ) : null}
      <ChevronRight size={16} className="service-row-chev" aria-hidden="true" />
    </button>
  )
}

function ServicePage({ id, summary, view, onView, onBack, onOpenPerson, onPullSearch, profileButton, currentUserId }) {
  const [plan, setPlan] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback((fresh = false) =>
    getJson(`/api/meta?plan=${id}${fresh ? '&fresh=1' : ''}`)
      .then(data => { setPlan(data); setError('') })
      .catch(e => { setError(e.message); throw e }), [id])
  useEffect(() => { load().catch(() => {}) }, [load])
  const ptr = usePullToRefresh(() => load(true), onPullSearch)

  const startsAt = plan?.startsAt || summary?.startsAt
  const me = plan?.me || summary?.me
  const done = startsAt && new Date(startsAt) < new Date()
  const sub = [timeOf(startsAt), me && `${done ? 'You were' : "You're"} on ${listOf(me.positions) || 'the team'}`].filter(Boolean).join(' · ')

  return (
    <div className="home-scroll" ref={ptr.ref}>
      {ptr.indicator}
      <div className="home-inner service-page">
        <div className="page-topbar">
          <button className="back-link" onClick={onBack}><ChevronLeft size={22} strokeWidth={2.2} />Services</button>
          {profileButton}
        </div>
        <header className="section-head service-head">
          <h1 className="section-title">{startsAt ? dateTitle(startsAt) : 'Service'}</h1>
          {sub && <p className="service-sub">{sub}</p>}
        </header>

        <div className="range-tabs service-tabs" role="tablist" aria-label="Service">
          {['order', 'team'].map(v => (
            <button key={v} role="tab" aria-selected={view === v}
              className={`range-tab${view === v ? ' active' : ''}`} onClick={() => onView(v)}>
              {v === 'order' ? 'Order' : 'Team'}
            </button>
          ))}
        </div>

        <div className="service-content">
          {error ? (
            <div className="home-error">
              {error}
              <button className="home-link" onClick={() => load(true).catch(() => {})}><RefreshCw size={13} /> Try again</button>
            </div>
          ) : !plan ? (
            <div className="home-empty home-empty-quiet"><div><span>Loading the service…</span></div></div>
          ) : view === 'team' ? (
            <TeamView plan={plan} onOpenPerson={onOpenPerson} currentUserId={currentUserId} />
          ) : (
            <OrderView plan={plan} />
          )}
        </div>
      </div>
    </div>
  )
}

function OrderView({ plan }) {
  if (!plan.canViewOrder || !plan.sections.length) {
    return <div className="home-empty home-empty-quiet"><div><span>No order of service for this one yet.</span></div></div>
  }
  return plan.sections.map((sec, i) => {
    const timed = sec.items.some(it => it.at)
    const first = sec.items.find(it => it.at)
    return (
      <section className="service-section" key={i}>
        <div className="home-section-head">
          <h2>{sec.title || 'Order'}{first ? ` · ${timeOf(first.at)}` : ''}</h2>
        </div>
        <div className="home-list">
          {sec.items.map(it => <OrderItem key={it.id} it={it} timed={timed} />)}
        </div>
      </section>
    )
  })
}

function OrderItem({ it, timed }) {
  const song = it.type === 'song'
  const detail = song ? [it.key && `Key of ${it.key}`, it.arrangement].filter(Boolean).join(' · ') : ''
  const len = minutes(it.length)
  return (
    <div className={`order-item${song ? ' order-song' : ''}`}>
      {timed && <span className="order-time">{shortTime(it.at)}</span>}
      <div className="order-main">
        <div className="order-title">{it.title}</div>
        {detail && <div className="order-detail">{detail}</div>}
        {it.note && <div className="order-note">{it.note}</div>}
      </div>
      {len && <span className="order-len">{len}</span>}
    </div>
  )
}

const STATUS_LABEL = { confirmed: 'Confirmed', waiting: 'Waiting', declined: 'Declined' }

function TeamView({ plan, onOpenPerson, currentUserId }) {
  const going = plan.team.filter(m => m.status !== 'declined')
  const confirmed = going.filter(m => m.status === 'confirmed').length
  const waiting = going.length - confirmed
  const open = (plan.needed || []).reduce((n, x) => n + x.quantity, 0)
  const counts = [
    `${confirmed} confirmed`,
    waiting && `${waiting} waiting to confirm`,
    open && `${open} ${open === 1 ? 'spot' : 'spots'} open`,
  ].filter(Boolean).join(' · ')

  const teams = []
  for (const m of plan.team) {
    let t = teams.find(x => x.name === m.team)
    if (!t) teams.push(t = { name: m.team, members: [] })
    t.members.push(m)
  }

  if (!plan.team.length && !open) {
    return <div className="home-empty home-empty-quiet"><div><span>Nobody is scheduled for this service yet.</span></div></div>
  }

  return (
    <>
      <p className="service-counts">{counts}</p>
      {teams.map(t => (
        <section className="service-section" key={t.name}>
          <div className="home-section-head"><h2>{t.name}</h2></div>
          <div className="home-list">
            {t.members.map(m => {
              const person = plan.people?.[m.personId]
              const me = String(m.personId) === String(currentUserId)
              const body = (
                <>
                  <Avatar person={{ name: m.name, avatar: person?.avatar }} className="avatar team-avatar" />
                  <span className="team-main">
                    <span className="team-name">{m.name}{me && <span className="you-pill">You</span>}</span>
                    <span className="team-pos">{m.position}</span>
                  </span>
                  <span className={`service-chip chip-${m.status}`}>{STATUS_LABEL[m.status]}</span>
                </>
              )
              const cls = `team-row${m.status === 'declined' ? ' team-declined' : ''}`
              return m.personId
                ? <button key={m.id} className={cls} onClick={() => onOpenPerson(m.personId, person)}>{body}</button>
                : <div key={m.id} className={cls}>{body}</div>
            })}
          </div>
        </section>
      ))}
      {open > 0 && (
        <section className="service-section">
          <div className="home-section-head"><h2>Still needed</h2></div>
          <div className="needed-chips">
            {plan.needed.map(n => (
              <span key={n.id || `${n.team}-${n.position}`} className="needed-chip">
                {n.position}{n.quantity > 1 ? ` ×${n.quantity}` : ''}{n.team && <span>{n.team}</span>}
              </span>
            ))}
          </div>
        </section>
      )}
    </>
  )
}
