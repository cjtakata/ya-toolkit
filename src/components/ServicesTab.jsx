import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw, CalendarX, Plus, MessageCircle, Music } from 'lucide-react'
import usePullToSearch from './usePullToSearch.jsx'
import useAutoRefresh from './useAutoRefresh.js'
import UpdatedLine from './UpdatedLine.jsx'
import { keepSame } from './freshness.js'
import useSwipeBack from './useSwipeBack.js'
import { trackStyle } from './useSwipeTabs.js'
import { SERVICE_VIEWS } from './TabBar.jsx'
import Avatar from './Avatar.jsx'
import ItemSheet from './ServiceItemSheet.jsx'
import SongSheet from './ServiceSongSheet.jsx'
import useDragOrder from './useDragOrder.js'
import SpotSheet from './ServiceSpotSheet.jsx'
import MemberSheet from './ServiceMemberSheet.jsx'
import NeededSheet from './ServiceNeededSheet.jsx'
import CommentsView from './ServiceComments.jsx'
import { commentTargets } from './serviceComments.js'
import { weekdayOf, monthOf, dayOf, dateTitle, timeOf, shortTime, minutes, listOf } from './servicesFormat.js'

// Services tab (from Planning Center Services):
//   the list of upcoming (or the last 10 past) YA services, and a full page for one service with
//   Order and Team tabs. Tapping an order item opens it in a sheet; Services
//   editors can edit its details there (ServiceItemSheet.jsx), with Undo, add
//   a new item below it or at the end of the order, add a song from the
//   Planning Center song library (ServiceSongSheet.jsx), delete it (after a
//   confirm, since Planning Center can't bring it back), and move one by
//   pressing and holding it, then dragging it (useDragOrder.js), with Undo. The page slides in over the list inside this tab.
//   Its tabs (Order · Team · Comments) live in the bottom bar, with a Back
//   button: the app's tab bar morphs into them while a service is open
//   (TabBar.jsx). This page tells the app how many comments it has
//   (onCommentCount) for the count on Comments. Swipe left or right on the page to move between those tabs
//   (useSwipeBack.js). "< Services" at the top, Back, or a swipe right on Order (or from the left edge) goes back. Tapping someone on Team opens
//   their request to serve in a sheet (ServiceMemberSheet.jsx): their answer,
//   when they were asked, Bump and Remove for schedulers, and View profile, which opens
//   their profile sheet like anywhere else in the app. Open spots show inside
//   their team; Services schedulers get Add on each one, which opens a sheet
//   to pick someone and ask them (ServiceSpotSheet.jsx), with Undo.
//   Schedulers can also open a needed position (Add a needed position at the
//   bottom), and tap an open spot to change how many or remove it
//   (ServiceNeededSheet.jsx), with Undo.
//   A third tab, Comments (ServiceComments.jsx), holds the leaders' and
//   team's comments on the service in one feed, kept in the Toolkit only.
// Data: /api/meta?services=1 (or =past) and /api/meta?plan=<id> (api/_lib/services.js);
// comments from /api/notes?plan=<id> (api/_lib/serviceComments.js).
// Both keep themselves up to date while shown (useAutoRefresh.js): quietly,
// swapping in only what changed, and never while a sheet or Undo is up.

const SLIDE_MS = 340   // matches .services-pane's transition in index.css
// The Upcoming | Past switch is off for now (Dec 12): the list shows upcoming
// services only. Set to true to bring Past back; everything behind it is kept.
const SHOW_PAST = false

async function getJson(url) {
  const r = await fetch(url)
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.error || "Couldn't load services from Planning Center.")
  return data
}

export default function ServicesTab({ active, serviceId, view = 'order', onOpenService, onBack, onView, onOpenPerson, onPullSearch, profileButton, currentUserId, onAnswered,
  currentUser = '', viewOnly = false, leaders = [], unread = [], onCommentsRead, onCommentCount }) {
  // Upcoming | Past. Each list loads the first time it's shown, then stays.
  const [when, setWhen]   = useState('upcoming')
  const [lists, setLists] = useState({ upcoming: null, past: null })
  const [errs, setErrs]   = useState({ upcoming: '', past: '' })
  const [listAt, setListAt] = useState({ upcoming: null, past: null })   // when each list last loaded
  // quiet: a background refresh, which keeps the list on screen if it fails.
  const loadList = useCallback((which, fresh = false, quiet = false) =>
    getJson(`/api/meta?services=${which === 'past' ? 'past' : '1'}${fresh ? '&fresh=1' : ''}`)
      .then(data => {
        setLists(prev => {
          const next = keepSame(prev[which], Array.isArray(data) ? data : [])
          return next === prev[which] ? prev : { ...prev, [which]: next }
        })
        setErrs(prev => (prev[which] ? { ...prev, [which]: '' } : prev))
        setListAt(prev => ({ ...prev, [which]: Date.now() }))
      })
      .catch(e => { if (!quiet) setErrs(prev => ({ ...prev, [which]: e.message })); throw e }), [])
  // The list keeps itself up to date while it's the page you're looking at.
  useAutoRefresh({
    refresh: () => loadList(when, false, true), updatedAt: listAt[when],
    paused: !active || !!serviceId, kick: when,
  })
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

  // Swipe left and right on the page to move between Order, Team and Comments;
  // a swipe right on Order, or from the screen's left edge, goes back to the
  // list (the tab-bar swipe skips the page: data-no-swipe).
  const pageRef = useRef(null)
  const listRef = useRef(null)
  useSwipeBack({ pageRef, listRef, onBack, mounted: pageId, enabled: !!serviceId,
    view: pageView, views: VIEW_KEYS, onView })

  const summary = [...(lists.upcoming || []), ...(lists.past || [])].find(s => s.id === pageId) || null

  // A service's comment count on its row: the list's own count, or the page's
  // once you've opened it, so a comment you just posted shows on the way back.
  const [seenCounts, setSeenCounts] = useState({})
  const onCountLoaded = useCallback((id, n) => setSeenCounts(prev => (prev[id] === n ? prev : { ...prev, [id]: n })), [])
  // Services with something new for you in their comments (mention, reply or new comments).
  const newComments = useMemo(() => new Set((unread || [])
    .filter(e => e.kind === 'svc-mention' || e.kind === 'svc-comment').map(e => String(e.planId))), [unread])

  return (
    <div className="services-stack">
      {/* The list stays mounted under the page so it keeps its scroll spot. */}
      <div ref={listRef} className={`services-pane services-list-pane${pushed ? ' pushed' : ''}`} aria-hidden={pushed || undefined}>
        <ServiceList when={when} onWhen={setWhen} list={lists[when]} error={errs[when]}
          onRetry={() => { setErrs(prev => ({ ...prev, [when]: '' })) }}
          onOpen={onOpenService} updatedAt={listAt[when]} onRefreshNow={() => loadList(when, true)}
          onPullSearch={onPullSearch} profileButton={profileButton}
          seenCounts={seenCounts} newComments={newComments} />
      </div>
      {pageId && (
        <div ref={pageRef} data-no-swipe className={`services-pane services-page-pane${pushed && serviceId ? ' in' : ''}`}>
          <ServicePage key={pageId} id={pageId} active={active && serviceId === pageId}
            summary={summary} view={pageView} onView={onView} onBack={onBack}
            onOpenPerson={onOpenPerson} onPullSearch={onPullSearch} profileButton={profileButton}
            currentUserId={currentUserId} currentUser={currentUser} viewOnly={viewOnly} leaders={leaders}
            unread={unread} onCommentsRead={onCommentsRead} onCommentCount={onCommentCount} onCountLoaded={onCountLoaded}
            onAnswered={() => { onAnswered?.(); loadList('upcoming', true).catch(() => {}) }} />
        </div>
      )}
    </div>
  )
}

const VIEW_KEYS = SERVICE_VIEWS.map(v => v.key)

function ServiceList({ when, onWhen, list, error, onRetry, onOpen, updatedAt, onRefreshNow, onPullSearch, profileButton, seenCounts = {}, newComments }) {
  const ptr = usePullToSearch(onPullSearch)
  const past = when === 'past'
  return (
    <div className="home-scroll" ref={ptr.ref}>
      {ptr.indicator}
      <div className="home-inner">
        <header className="section-head page-head">
          <div>
            <h1 className="section-title">Services</h1>
            <span className="section-sub">{past ? 'The last 10 YA services' : 'Upcoming YA services'}</span>
            <UpdatedLine at={list && updatedAt} onRefresh={onRefreshNow} />
          </div>
          {profileButton}
        </header>

        {SHOW_PAST && (
          <div className="range-tabs services-when" role="tablist" aria-label="Which services">
            {[['upcoming', 'Upcoming'], ['past', 'Past']].map(([k, label]) => (
              <button key={k} role="tab" aria-selected={when === k} className={`range-tab${when === k ? ' active' : ''}`}
                onClick={() => onWhen(k)}>{label}</button>
            ))}
          </div>
        )}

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
            {list.map(s => <ServiceRow key={s.id} s={s} past={past} onOpen={() => onOpen(s.id)}
              comments={seenCounts[s.id] ?? s.comments ?? 0} fresh={newComments?.has(String(s.id))} />)}
          </div>
        )}
      </div>
    </div>
  )
}

// One service in the list, with nothing on the right but the chevron, so the
// time and counts keep the row's width and don't wrap:
//   Thursday · 7:00 PM  [speech bubble] 2      the comment count, when there are any
//   Speaker · 9 scheduled · 7 open             your role first: blue once you've
//                                              accepted, amber while you're asked;
//                                              open spots amber when you're not on it
// comments: how many comments the service has; fresh: something new in them
// for you (mention, reply or new comments), which turns the count blue.
function ServiceRow({ s, past, onOpen, comments = 0, fresh = false }) {
  const counts = past
    ? (s.scheduled ? `${s.scheduled} served` : 'Nobody scheduled')
    : s.scheduled ? `${s.scheduled} scheduled` : s.open ? 'Nobody scheduled' : 'Nobody scheduled yet'
  const open = !past && s.open ? `${s.open} open` : ''
  const role = s.me ? (s.me.positions[0] || 'You') : ''
  const asked = !!s.me && !past && !s.me.confirmed
  const roleLabel = asked && s.me.asked?.length ? `Asked · ${role}` : role
  return (
    <button className="service-row" onClick={onOpen}>
      <span className="service-date" aria-hidden="true">
        <span className="service-date-mon">{monthOf(s.startsAt)}</span>
        <span className="service-date-day">{dayOf(s.startsAt)}</span>
      </span>
      <span className="service-row-main">
        <span className="service-row-head">
          <span className="service-row-title">{weekdayOf(s.startsAt)} · {timeOf(s.startsAt)}</span>
          {comments > 0 && (
            <span className={`service-comments${fresh ? ' fresh' : ''}`}
              aria-label={`${comments} ${comments === 1 ? 'comment' : 'comments'}${fresh ? ', new for you' : ''}`}>
              <MessageCircle size={13} strokeWidth={2.4} aria-hidden="true" />{comments}
            </span>
          )}
        </span>
        <span className="service-row-sub">
          {s.me && <><span className={`service-role${asked ? ' asked' : ''}`}>{roleLabel}</span> · </>}
          {s.title ? `${s.title} · ` : ''}{counts}
          {open && <> · <span className={s.me ? '' : 'service-open'}>{open}</span></>}
        </span>
      </span>
      <ChevronRight size={16} className="service-row-chev" aria-hidden="true" />
    </button>
  )
}

async function sendComment(body) {
  const r = await fetch('/api/notes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.error || "Couldn't save the comment. Try again.")
  return data
}


function ServicePage({ id, active, summary, view, onView, onBack, onOpenPerson, onPullSearch, profileButton, currentUserId, onAnswered,
  currentUser, viewOnly, leaders, unread, onCommentsRead, onCommentCount, onCountLoaded }) {
  const [plan, setPlan] = useState(null)
  const [error, setError] = useState('')
  const [planAt, setPlanAt] = useState(null)
  // quiet: a background refresh, which keeps the page on screen if it fails.
  const load = useCallback((fresh = false, quiet = false) =>
    getJson(`/api/meta?plan=${id}${fresh ? '&fresh=1' : ''}`)
      .then(data => { setPlan(prev => keepSame(prev, data)); setError(''); setPlanAt(Date.now()) })
      .catch(e => { if (!quiet) setError(e.message); throw e }), [id])
  useEffect(() => { load().catch(() => {}) }, [load])
  // Each tab is its own scrolling page in a sideways track, so pull to search
  // works at the top of each.
  const ptrOrder = usePullToSearch(onPullSearch)
  const ptrTeam = usePullToSearch(onPullSearch)
  const ptrComments = usePullToSearch(onPullSearch)

  // Comments on this service (the Comments tab, item counts, item sheets).
  const [comments, setComments] = useState(null)
  // The count on Comments in the bottom bar (TabBar.jsx) comes from here.
  const commentCount = comments?.length || 0
  useEffect(() => { onCommentCount?.(id, commentCount) }, [id, commentCount])
  useEffect(() => { if (comments) onCountLoaded?.(id, comments.length) }, [id, comments])
  const [commentsErr, setCommentsErr] = useState('')
  const loadComments = useCallback((quiet = false) =>
    fetch(`/api/notes?plan=${id}`)
      .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "Couldn't load comments."); return d })
      .then(d => { setComments(prev => keepSame(prev, Array.isArray(d.comments) ? d.comments : [])); setCommentsErr('') })
      .catch(e => { if (!quiet) setCommentsErr(e.message); throw e }), [id])
  useEffect(() => { loadComments().catch(() => {}) }, [loadComments])
  const postComment = async p => {
    const data = await sendComment({ action: 'svc-comment', planId: id, ...p })
    setComments(prev => [...(prev || []), data.comment])
    return data
  }
  const editComment = async (c, body) => {
    const { comment } = await sendComment({ action: 'svc-edit', planId: id, commentId: c.id, body })
    setComments(prev => (prev || []).map(x => (x.id === comment.id ? comment : x)))
  }
  const deleteComment = async c => {
    const { deleted } = await sendComment({ action: 'svc-delete', planId: id, commentId: c.id })
    const gone = new Set(deleted || [c.id])
    setComments(prev => (prev || []).filter(x => !gone.has(x.id)))
  }
  // Like / unlike shows right away, and goes back if saving fails.
  const likeComment = async c => {
    const like = !c.likedByMe
    const swap = next => setComments(prev => (prev || []).map(x => (x.id === c.id ? { ...x, ...next } : x)))
    swap({ likedByMe: like, likes: like ? [...(c.likes || []).filter(n => n !== currentUser), currentUser] : (c.likes || []).filter(n => n !== currentUser) })
    try { swap((await sendComment({ action: 'svc-like', planId: id, commentId: c.id, like })).comment) }
    catch { swap({ likedByMe: c.likedByMe, likes: c.likes }) }
  }
  const targets = useMemo(() => commentTargets(plan, leaders, { viewOnly }), [plan, leaders, viewOnly])

  // Opening the Comments tab reads this service's mentions, replies and new comments.
  const unreadHere = (unread || []).filter(u => u.type === 'service-comment' && String(u.planId) === String(id))
  const reading = useRef(false)
  useEffect(() => {
    if (!active || view !== 'comments' || !unreadHere.length || reading.current) return
    reading.current = true
    sendComment({ action: 'svc-read', planId: id })
      .then(left => { onCommentsRead?.(left); loadComments(true).catch(() => {}) })
      .catch(() => {})
      .finally(() => { reading.current = false })
  }, [active, view, unreadHere.length, id])

  // The item open in the sheet (or a new one being added), and the last
  // change (for Undo).
  const [itemId, setItemId] = useState(null)
  const [adding, setAdding] = useState(null)   // { afterId, afterTitle } while adding
  const [addingSong, setAddingSong] = useState(null)   // { afterId } while the Add song sheet is up
  const [undo, setUndo] = useState(null)       // { kind, itemId, memberId, title, back, current, busy, error }
  const [spot, setSpot] = useState(null)       // the open spot being filled: { teamId, team, position, open }
  const [member, setMember] = useState(null)   // the person on the team whose request is open in a sheet
  const [needed, setNeeded] = useState(null)   // { add: true } or the open spot being changed
  const undoTimer = useRef(null)
  useEffect(() => () => clearTimeout(undoTimer.current), [])
  // Keep the page up to date while it's on screen, but not while an item or
  // open spot sheet is up, or Undo is still on offer.
  useAutoRefresh({
    refresh: () => Promise.all([load(false, true), loadComments(true).catch(() => {})]), updatedAt: planAt,
    paused: !active || !!itemId || !!adding || !!addingSong || !!spot || !!member || !!needed || !!undo,
  })
  const items = plan ? plan.sections.flatMap(sec => sec.items) : []
  const openItem = adding
    ? { id: `new:${adding.afterId || 'end'}`, isNew: true, type: 'item', title: '', length: 0, note: '', person: '', at: null, ...adding }
    : items.find(it => it.id === itemId) || null
  const closeSheet = () => { setItemId(null); setAdding(null) }
  // Moving an item: OrderView's long-press drag hands over the new order
  // (every item id, headers included). One write, then Undo puts it back.
  const reorder = async (ids, before, movedId) => {
    const title = plan?.order?.find(o => o.id === movedId)?.title || 'item'
    try {
      await send('PUT', null, { ids, before })
      showToast({ kind: 'move', itemId: 'order', back: before, current: ids, text: `Moved ${title}` })
    } catch (e) {
      showToast({ kind: 'note', text: e.message }, 6000)
      throw e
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
  const addSong = (song, afterId) => send('POST', null, { song, afterId: afterId || null })
  // Undo removes the song just added.
  const onSongAdded = (song, result) => {
    const title = result?.title || song.title
    showToast({ kind: 'add', itemId: result?.id, title, text: `Added ${title}` })
  }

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
  // Someone was just asked (or penciled in) for an open spot: show them on
  // the team, and offer Undo, which takes them back off the plan.
  // Someone was just taken off their spot from their sheet (no Undo: ask
  // them again from the open spot).
  const onRemoved = async r => {
    await load(true).catch(() => {})
    onAnswered?.()
    showToast({ kind: 'note', text: `Removed ${r.name}${r.position ? ` from ${r.position}` : ''}${r.reopened ? '. The spot is open again.' : ''}` }, 6000)
  }
  const onScheduled = async r => {
    await load(true).catch(() => {})
    showToast({ kind: 'schedule', memberId: r.memberId,
      text: r.sent ? `Asked ${r.name} for ${r.position}${r.emailed === false ? ". The email didn't go out, so let them know." : r.emailed ? '. Emailed them to answer.' : ''}` : `Penciled ${r.name} in for ${r.position}` })
  }
  const unschedule = async memberId => {
    const r = await fetch(`/api/meta?plan=${id}&member=${memberId}`, { method: 'DELETE' })
    const data = await r.json().catch(() => ({}))
    await load(true).catch(() => {})
    if (!r.ok) throw new Error(data.error || "Couldn't undo that in Planning Center.")
  }
  // Open spots: open new ones, change how many, or remove them. One write
  // through /api/meta?plan=&needed=, then the page reloads.
  const sendNeeded = async (method, body) => {
    const r = await fetch(`/api/meta?plan=${id}&needed=${method === 'POST' ? 'new' : body.neededId}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const data = await r.json().catch(() => ({}))
    await load(true).catch(() => {})
    if (!r.ok) throw Object.assign(new Error(data.error || "Couldn't save the open spots to Planning Center."), { status: r.status })
    return data
  }
  const spotsWord = n => `${n} ${n === 1 ? 'spot' : 'spots'}`
  const saveNeeded = async (action, body) => {
    if (action === 'open') {
      const r = await sendNeeded('POST', body)
      // Undo puts the count back (removing the position if it wasn't open before).
      showToast({ kind: 'needed', neededId: r.neededId, back: r.before, current: r.quantity,
        teamId: r.teamId, position: r.position,
        text: r.before ? `${r.position} now has ${spotsWord(r.quantity)} open` : `Opened ${spotsWord(r.quantity)} for ${r.position}` })
      return
    }
    const { spot, quantity } = body
    const r = quantity === 0
      ? await sendNeeded('DELETE', { neededId: spot.id, before: spot.quantity })
      : await sendNeeded('PATCH', { neededId: spot.id, quantity, before: spot.quantity })
    showToast({ kind: 'needed', neededId: r.neededId, back: r.before, current: r.quantity,
      teamId: r.teamId || spot.teamId, position: r.position || spot.position,
      text: quantity === 0 ? `Removed the open ${r.position || spot.position} ${r.before === 1 ? 'spot' : 'spots'}` : `${r.position || spot.position} now has ${spotsWord(quantity)} open` })
  }
  const undoNeeded = u => {
    if (u.current === 0) return sendNeeded('POST', { teamId: u.teamId, position: u.position, quantity: u.back })
    if (u.back === 0) return sendNeeded('DELETE', { neededId: u.neededId, before: u.current })
    return sendNeeded('PATCH', { neededId: u.neededId, quantity: u.back, before: u.current })
  }
  const canUndo = u => !!(u.itemId || u.memberId || (u.kind === 'needed' && (u.neededId || u.current === 0)))
  const doUndo = async () => {
    if (!undo || undo.busy || !canUndo(undo)) return
    clearTimeout(undoTimer.current)
    setUndo(u => ({ ...u, busy: true }))
    try {
      if (undo.kind === 'move') await send('PUT', null, { ids: undo.back, before: undo.current })
      else if (undo.kind === 'schedule') await unschedule(undo.memberId)
      else if (undo.kind === 'needed') await undoNeeded(undo)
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
  const asked = !done && plan?.me?.asked?.length ? plan.me.asked : []
  const onlyAsked = asked.length && !plan.me.confirmed && asked.length === plan.me.positions.length
  const sub = [timeOf(startsAt), me && (onlyAsked
    ? `You're asked for ${listOf(me.positions) || 'the team'}`
    : `${done ? 'You were' : "You're"} on ${listOf(me.positions) || 'the team'}`)].filter(Boolean).join(' · ')

  // Answer your own request to serve (Accept / Decline on the card below the title).
  const answer = async (ask, response, reason = '') => {
    const r = await fetch(`/api/meta?plan=${id}&member=${ask.memberId}&answer=${response}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }),
    })
    const data = await r.json().catch(() => ({}))
    await load(true).catch(() => {})
    onAnswered?.()
    if (!r.ok) throw new Error(data.error || "Couldn't answer in Planning Center.")
    const what = ask.position || ask.team || 'this service'
    showToast({ kind: 'answer', text: response === 'accept' ? `You're on for ${what}` : `Declined ${what}` }, 5000)
  }

  // The top of the page (Services link, date, requests to serve) stays still
  // above the tabs; only the tabs' content slides between Order, Team and Comments.
  const head = (
    <>
      <div className="page-topbar">
        <button className="back-link" onClick={onBack}><ChevronLeft size={22} strokeWidth={2.2} />Services</button>
        {profileButton}
      </div>
      <header className="section-head service-head">
        <h1 className="section-title">{startsAt ? dateTitle(startsAt) : 'Service'}</h1>
        {sub && <p className="service-sub">{sub}</p>}
        <UpdatedLine at={plan && planAt} onRefresh={() => load(true)} />
      </header>
      {asked.map(a => <AskCard key={a.memberId} ask={a} onAnswer={answer} />)}
    </>
  )
  const planState = error ? (
    <div className="home-error">
      {error}
      <button className="home-link" onClick={() => load(true).catch(() => {})}><RefreshCw size={13} /> Try again</button>
    </div>
  ) : !plan ? (
    <div className="home-empty home-empty-quiet"><div><span>Loading the service…</span></div></div>
  ) : null
  const pane = (key, ptr, body) => {
    const off = view !== key
    return (
      <div className="svc-view" key={key} aria-hidden={off || undefined} inert={off ? '' : undefined}>
        <div className="home-scroll" ref={ptr.ref}>
          {ptr.indicator}
          <div className="home-inner service-page">
            <div className="service-content">{body}</div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="svc-page">
      <div className="svc-head">{head}</div>
      {/* Order, Team and Comments sit side by side, all drawn and loaded, like
          the app's main tabs; the track slides between them and follows a
          swipe (useSwipeBack.js). */}
      <div className="svc-pager">
      <div className="svc-track" data-view-track style={trackStyle(Math.max(0, VIEW_KEYS.indexOf(view)))}>
        {pane('order', ptrOrder, planState || (
          <OrderView plan={plan} onOpenItem={setItemId} onReorder={reorder}
            onAdd={() => { const last = items[items.length - 1]; setAdding({ afterId: last?.id || null, afterTitle: last?.title || '' }) }}
            onAddSong={() => setAddingSong({ afterId: null })} />
        ))}
        {pane('team', ptrTeam, planState || (
          <TeamView plan={plan} onOpenMember={setMember} currentUserId={currentUserId} onAddToSpot={setSpot}
            canOpen={!!plan.canSchedule && !done} onOpenSpot={setNeeded} onAddNeeded={() => setNeeded({ add: true })} />
        ))}
        {pane('comments', ptrComments, (
          <CommentsView comments={comments} error={commentsErr} onRetry={() => loadComments().catch(() => {})}
            targets={targets}
            currentUser={currentUser} currentUserId={currentUserId}
            onPost={postComment} onEdit={editComment} onDelete={deleteComment} onLike={likeComment}
            onOpenItem={itemId => { if (items.some(it => it.id === itemId)) setItemId(itemId) }} />
        ))}
      </div>
      </div>
      <ItemSheet item={openItem} plan={plan} canEdit={!!plan?.canEdit}
        onClose={closeSheet} onSave={saveItem} onSaved={onSaved}
        onDelete={deleteItem} onDeleted={onDeleted}
        onAddBelow={it => { setItemId(null); setAdding({ afterId: it.id, afterTitle: it.title }) }}
        onAddSongBelow={it => { setItemId(null); setAddingSong({ afterId: it.id }) }}
 />
      <SongSheet open={addingSong} plan={plan} items={items} onClose={() => setAddingSong(null)}
        onAdd={addSong} onAdded={onSongAdded} />
      <SpotSheet spot={spot} plan={plan} onClose={() => setSpot(null)} onScheduled={onScheduled} />
      <NeededSheet needed={needed} plan={plan} onClose={() => setNeeded(null)} onSave={saveNeeded}
        onFill={n => { setNeeded(null); setSpot({ teamId: n.teamId, team: n.team, position: n.position, open: n.quantity }) }} />
      <MemberSheet member={member} plan={plan} currentUserId={currentUserId}
        onClose={() => setMember(null)} onOpenPerson={onOpenPerson} onRemoved={onRemoved} />
      {undo && (
        <div className="service-toast" role="status">
          <span>{undo.error || (undo.busy ? 'Undoing…' : undo.text)}</span>
          {!undo.error && !undo.busy && canUndo(undo) && undo.kind !== 'delete' && <button onClick={doUndo}>Undo</button>}
        </div>
      )}
    </div>
  )
}

// A request to serve waiting on your answer: Accept, or Decline with an
// optional reason for your leader. Planning Center gets the answer as yours.
function AskCard({ ask, onAnswer }) {
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const go = async response => {
    if (busy) return
    setBusy(response); setErr('')
    try { await onAnswer(ask, response, response === 'decline' ? reason : '') }
    catch (e) { setErr(e.message); setBusy('') }
  }
  const spot = [ask.team, ask.position].filter(Boolean).join(' · ') || 'This service'
  return (
    <section className="ask-card" aria-label="Request to serve">
      <div className="ask-card-head">
        <span className="ask-card-kicker">You're asked to serve</span>
        <span className="ask-card-spot">{spot}</span>
      </div>
      {declining ? (
        <>
          <label className="ask-card-label" htmlFor={`why-${ask.memberId}`}>Reason for your leader (optional)</label>
          <textarea id={`why-${ask.memberId}`} className="ask-card-reason" rows={2} maxLength={500}
            value={reason} onChange={e => setReason(e.target.value)} placeholder="Out of town that week" />
          <p className="ask-card-note">Planning Center tells your leader, and your team may ask someone else to cover it. You can't take a decline back here.</p>
          <div className="ask-card-actions">
            <button className="ask-btn" disabled={!!busy} onClick={() => setDeclining(false)}>Cancel</button>
            <button className="ask-btn ask-btn-decline" disabled={!!busy} onClick={() => go('decline')}>
              {busy === 'decline' ? 'Declining…' : 'Decline'}
            </button>
          </div>
        </>
      ) : (
        <div className="ask-card-actions">
          <button className="ask-btn" disabled={!!busy} onClick={() => setDeclining(true)}>Decline…</button>
          <button className="ask-btn ask-btn-accept" disabled={!!busy} onClick={() => go('accept')}>
            {busy === 'accept' ? 'Accepting…' : 'Accept'}
          </button>
        </div>
      )}
      {err && <p className="ask-card-error" role="alert">{err}</p>}
    </section>
  )
}

function OrderView({ plan, onOpenItem, onAdd, onAddSong, onReorder }) {
  const editing = !!(plan.canEdit && plan.canViewOrder)
  const order = (plan.order || []).map(o => o.id)
  const canMove = editing && !!onReorder && (plan.order || []).filter(o => o.type !== 'header').length > 1
  const dragRef = useDragOrder({ enabled: canMove, order, onDrop: onReorder })
  const add = editing && <>
    {canMove && <p className="order-hint">Press and hold an item to drag it somewhere else.</p>}
    <div className="order-adds">
      <button className="order-add" onClick={onAddSong}><Music size={16} strokeWidth={2.4} />Add song</button>
      <button className="order-add" onClick={onAdd}><Plus size={17} strokeWidth={2.4} />Add item</button>
    </div>
  </>
  if (!plan.canViewOrder || !plan.sections.length) {
    return <>
      <div className="home-empty home-empty-quiet"><div><span>No order of service for this one yet.</span></div></div>
      {add}
    </>
  }
  return <div ref={dragRef} className={`order-view${canMove ? ' order-movable' : ''}`}>{plan.sections.map((sec, i) => {
    const timed = sec.items.some(it => it.at)
    const first = sec.items.find(it => it.at)
    return (
      <section className="service-section" key={i}>
        <div className="home-section-head" data-order-id={sec.id || ''}>
          <h2>{sec.title || 'Order'}{first ? ` · ${timeOf(first.at)}` : ''}</h2>
        </div>
        <div className="home-list">
          {sec.items.map(it => <OrderItem key={it.id} it={it} timed={timed} movable={canMove} onOpen={() => onOpenItem(it.id)} />)}
        </div>
      </section>
    )
  })}{add}</div>
}

function OrderItem({ it, timed, movable, onOpen }) {
  const song = it.type === 'song'
  const detail = song ? [it.key && `Key of ${it.key}`, it.arrangement].filter(Boolean).join(' · ') : ''
  const len = minutes(it.length)
  return (
    <button className={`order-item${song ? ' order-song' : ''}`} onClick={onOpen}
      data-order-id={it.id} data-drag-id={movable ? it.id : undefined}>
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

// Everyone scheduled, by team, with each team's open spots at the end of it.
// Tapping someone opens their request to serve. Schedulers get Add on an open spot,
// can tap the spot to change how many are open, and can open a needed position
// from the button at the bottom (canOpen: schedulers, before the service).
function TeamView({ plan, onOpenMember, currentUserId, onAddToSpot, canOpen, onOpenSpot, onAddNeeded }) {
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
  const teamFor = (name, teamId) => {
    let t = teams.find(x => x.name === name)
    if (!t) teams.push(t = { name, teamId, members: [], spots: [] })
    if (!t.teamId && teamId) t.teamId = teamId
    return t
  }
  for (const m of plan.team) teamFor(m.team, m.teamId).members.push(m)
  for (const n of plan.needed || []) teamFor(n.team || 'Team', n.teamId).spots.push(n)

  const addNeeded = canOpen && (
    <button className="order-add team-add-needed" onClick={onAddNeeded}><Plus size={17} strokeWidth={2.4} />Add a needed position</button>
  )
  if (!plan.team.length && !open) {
    return (
      <>
        <div className="home-empty home-empty-quiet"><div><span>Nobody is scheduled for this service yet.</span></div></div>
        {addNeeded}
      </>
    )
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
              const status = m.notSent ? 'notsent' : m.status
              const body = (
                <>
                  <Avatar person={{ name: m.name, avatar: person?.avatar }} className="avatar team-avatar" />
                  <span className="team-main">
                    <span className="team-name">{m.name}{me && <span className="you-pill">You</span>}</span>
                    <span className="team-pos">{m.position}</span>
                  </span>
                  <span className={`service-chip chip-${status}`}>{m.notSent ? 'Not sent' : STATUS_LABEL[m.status]}</span>
                </>
              )
              const cls = `team-row${m.status === 'declined' ? ' team-declined' : ''}`
              return <button key={m.id} className={cls} onClick={() => onOpenMember(m)}>{body}</button>
            })}
            {t.spots.map(n => {
              const inner = (
                <>
                  <span className="avatar team-avatar team-open-avatar" aria-hidden="true"><Plus size={16} strokeWidth={2.4} /></span>
                  <span className="team-main">
                    <span className="team-name">{n.position}</span>
                    <span className="team-pos">{n.quantity > 1 ? `${n.quantity} open` : 'Open'}</span>
                  </span>
                </>
              )
              return (
              <div key={n.id || `${t.name}-${n.position}`} className="team-row team-open">
                {canOpen && n.id
                  ? <button className="team-open-main" aria-label={`${n.position}, ${n.quantity} open. Change how many`}
                      onClick={() => onOpenSpot({ ...n, team: n.team || t.name, teamId: n.teamId || t.teamId })}>{inner}</button>
                  : inner}
                {plan.canSchedule && t.teamId && (
                  <button className="team-add" aria-label={`Add someone for ${n.position}`}
                    onClick={() => onAddToSpot({ teamId: t.teamId, team: t.name, position: n.position, open: n.quantity })}>Add</button>
                )}
              </div>
              )
            })}
          </div>
        </section>
      ))}
      {addNeeded}
    </>
  )
}
