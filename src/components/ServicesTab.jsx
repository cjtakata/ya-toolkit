import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw, CalendarX, Plus, ChevronUp, ChevronDown, ArrowUpDown } from 'lucide-react'
import usePullToRefresh from './usePullToRefresh.jsx'
import useSwipeBack from './useSwipeBack.js'
import Avatar from './Avatar.jsx'
import ItemSheet from './ServiceItemSheet.jsx'
import { weekdayOf, monthOf, dayOf, dateTitle, timeOf, shortTime, minutes, listOf } from './servicesFormat.js'

// Services tab (from Planning Center Services):
//   the list of upcoming (or the last 10 past) YA services, and a full page for one service with
//   Order and Team tabs. Tapping an order item opens it in a sheet; Services
//   editors can edit its details there (ServiceItemSheet.jsx), with Undo, add
//   a new item below it or at the end of the order, delete it (after a
//   confirm, since Planning Center can't bring it back), and move items
//   ("Move items" on the order, or "Move" in an item's sheet: up/down arrows,
//   then Save, with Undo). The page replaces the list inside this tab, so the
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

  // The item open in the sheet (or a new one being added), and the last
  // change (for Undo).
  const [itemId, setItemId] = useState(null)
  const [adding, setAdding] = useState(null)   // { afterId, afterTitle } while adding
  const [undo, setUndo] = useState(null)       // { kind, itemId, title, back, current, busy, error }
  const undoTimer = useRef(null)
  useEffect(() => () => clearTimeout(undoTimer.current), [])
  const items = plan ? plan.sections.flatMap(sec => sec.items) : []
  const openItem = adding
    ? { id: `new:${adding.afterId || 'end'}`, isNew: true, type: 'item', title: '', length: 0, note: '', person: '', at: null, ...adding }
    : items.find(it => it.id === itemId) || null
  const closeSheet = () => { setItemId(null); setAdding(null) }
  // Moving items: the order being arranged (every item id, headers included)
  // and the item to show first, or null when not moving.
  const [moving, setMoving] = useState(null)   // { ids, focus, saving, error }
  const startMove = focus => { setItemId(null); setAdding(null); setMoving({ ids: plan.order.map(o => o.id), focus: focus || null, saving: false, error: '' }) }
  const saveMove = async () => {
    const before = plan.order.map(o => o.id)
    if (moving.ids.join() === before.join()) { setMoving(null); return }
    setMoving(m => ({ ...m, saving: true, error: '' }))
    try {
      await send('PUT', null, { ids: moving.ids, before })
      setMoving(null)
      showToast({ kind: 'move', itemId: 'order', back: before, current: moving.ids, text: 'Moved items in Planning Center' })
    } catch (e) {
      if (e.status === 409) setMoving(null)
      else setMoving(m => ({ ...m, saving: false, error: e.message }))
      if (e.status === 409) showToast({ kind: 'note', text: e.message }, 6000)
    }
  }

  // One write to Planning Center through /api/meta; the page reloads after.
  const send = async (method, itemPart, body) => {
    const r = await fetch(`/api/meta?plan=${id}${itemPart ? `&item=${itemPart}` : ''}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const data = await r.json().catch(() => ({}))
    if (r.status === 409) await load(true).catch(() => {})
    if (!r.ok) throw Object.assign(new Error(data.error || "Couldn't save to Planning Center."), { status: r.status })
    await load(true).catch(() => {})
    return data
  }
  const saveItem = (it, changes, before) => it.isNew
    ? send('POST', null, { fields: changes, afterId: it.afterId || null })
    : send('PATCH', it.id, { changes, before })
  const deleteItem = it => send('DELETE', it.id, { before: { title: it.title } })

  const showToast = (t, ms = 8000) => {
    clearTimeout(undoTimer.current)
    setUndo({ error: '', ...t })
    undoTimer.current = setTimeout(() => setUndo(null), ms)
  }
  const onSaved = (it, changes, before, result) => {
    if (it.isNew) {
      // Undo removes the item just added.
      showToast({ kind: 'add', itemId: result?.id, title: changes.title, text: `Added ${changes.title}` })
      return
    }
    // Undo puts back the fields that changed, if nobody has changed them since.
    const back = Object.fromEntries(Object.keys(changes).map(k => [k, before[k]]))
    const current = { ...before, ...changes }
    const title = changes.title || it.title
    showToast({ kind: 'edit', itemId: it.id, title, back, current, text: `Saved ${title} to Planning Center` })
  }
  const onDeleted = it => showToast({ kind: 'delete', title: it.title, text: `Deleted ${it.title}` }, 5000)
  const doUndo = async () => {
    if (!undo || undo.busy || !undo.itemId) return
    clearTimeout(undoTimer.current)
    setUndo(u => ({ ...u, busy: true }))
    try {
      if (undo.kind === 'move') await send('PUT', null, { ids: undo.back, before: undo.current })
      else if (undo.kind === 'add') await send('DELETE', undo.itemId, { before: { title: undo.title } })
      else await send('PATCH', undo.itemId, { changes: undo.back, before: undo.current })
      setUndo(null)
    } catch (e) {
      setUndo(u => ({ ...u, busy: false, error: e.message }))
      undoTimer.current = setTimeout(() => setUndo(null), 6000)
    }
  }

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
            moving ? (
              <MoveView plan={plan} moving={moving} onChange={ids => setMoving(m => ({ ...m, ids, error: '' }))}
                onCancel={() => setMoving(null)} onSave={saveMove} />
            ) : (
              <OrderView plan={plan} onOpenItem={setItemId} onMove={() => startMove(null)}
                onAdd={() => { const last = items[items.length - 1]; setAdding({ afterId: last?.id || null, afterTitle: last?.title || '' }) }} />
            )
          )}
        </div>
      </div>
      <ItemSheet item={openItem} plan={plan} canEdit={!!plan?.canEdit}
        onClose={closeSheet} onSave={saveItem} onSaved={onSaved}
        onDelete={deleteItem} onDeleted={onDeleted}
        onAddBelow={it => { setItemId(null); setAdding({ afterId: it.id, afterTitle: it.title }) }}
        onMove={it => startMove(it.id)} />
      {undo && (
        <div className="service-toast" role="status">
          <span>{undo.error || (undo.busy ? 'Undoing…' : undo.text)}</span>
          {!undo.error && !undo.busy && undo.itemId && !['delete', 'note'].includes(undo.kind) && <button onClick={doUndo}>Undo</button>}
        </div>
      )}
    </div>
  )
}

function OrderView({ plan, onOpenItem, onAdd, onMove }) {
  const editing = plan.canEdit && plan.canViewOrder
  const add = editing && (
    <div className="order-edit-row">
      <button className="order-add" onClick={onAdd}><Plus size={17} strokeWidth={2.4} />Add item</button>
      {(plan.order || []).filter(o => o.type !== 'header').length > 1 && (
        <button className="order-add" onClick={onMove}><ArrowUpDown size={16} strokeWidth={2.4} />Move items</button>
      )}
    </div>
  )
  if (!plan.canViewOrder || !plan.sections.length) {
    return <>
      <div className="home-empty home-empty-quiet"><div><span>No order of service for this one yet.</span></div></div>
      {add}
    </>
  }
  return <>{plan.sections.map((sec, i) => {
    const timed = sec.items.some(it => it.at)
    const first = sec.items.find(it => it.at)
    return (
      <section className="service-section" key={i}>
        <div className="home-section-head">
          <h2>{sec.title || 'Order'}{first ? ` · ${timeOf(first.at)}` : ''}</h2>
        </div>
        <div className="home-list">
          {sec.items.map(it => <OrderItem key={it.id} it={it} timed={timed} onOpen={() => onOpenItem(it.id)} />)}
        </div>
      </section>
    )
  })}{add}</>
}

// Moving items: the whole order (headers included, so an item can move into
// another section), each item with up/down arrows. Nothing reaches Planning
// Center until Save, which sends the new order in one go.
function MoveView({ plan, moving, onChange, onCancel, onSave }) {
  const byId = Object.fromEntries((plan.order || []).map(o => [o.id, o]))
  const ids = moving.ids
  const focusRef = useRef(null)
  useEffect(() => { focusRef.current?.scrollIntoView({ block: 'center' }) }, [])
  const move = (index, by) => {
    const to = index + by
    if (to < 0 || to >= ids.length) return
    const next = ids.slice()
    ;[next[index], next[to]] = [next[to], next[index]]
    onChange(next)
  }
  const changed = ids.join() !== (plan.order || []).map(o => o.id).join()
  return (
    <div className="move-view">
      <div className="move-bar">
        <button className="item-sheet-btn" onClick={onCancel} disabled={moving.saving}>Cancel</button>
        <span>Move items</span>
        <button className="item-sheet-btn bold" onClick={onSave} disabled={moving.saving || !changed}>{moving.saving ? 'Saving…' : 'Save'}</button>
      </div>
      <p className="move-help">Use the arrows to move an item. Moving past a heading puts it in that section.</p>
      {moving.error && <div className="home-error item-sheet-error">{moving.error}</div>}
      <div className="move-list">
        {ids.map((id, index) => {
          const o = byId[id]
          if (!o) return null
          if (o.type === 'header') return <div key={id} className="move-header">{o.title || 'Section'}</div>
          const focus = id === moving.focus
          return (
            <div key={id} className={`move-row${focus ? ' focus' : ''}${o.type === 'song' ? ' song' : ''}`} ref={focus ? focusRef : null}>
              <span className="move-title">{o.title}</span>
              <button aria-label={`Move ${o.title} up`} onClick={() => move(index, -1)} disabled={index === 0 || moving.saving}><ChevronUp size={20} /></button>
              <button aria-label={`Move ${o.title} down`} onClick={() => move(index, 1)} disabled={index === ids.length - 1 || moving.saving}><ChevronDown size={20} /></button>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function OrderItem({ it, timed, onOpen }) {
  const song = it.type === 'song'
  const detail = song ? [it.key && `Key of ${it.key}`, it.arrangement].filter(Boolean).join(' · ') : ''
  const len = minutes(it.length)
  return (
    <button className={`order-item${song ? ' order-song' : ''}`} onClick={onOpen}>
      {timed && <span className="order-time">{shortTime(it.at)}</span>}
      <span className="order-main">
        <span className="order-title">{it.title}</span>
        {detail && <span className="order-detail">{detail}</span>}
        {it.note && <span className="order-note">{it.note}</span>}
      </span>
      {len && <span className="order-len">{len}</span>}
    </button>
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
