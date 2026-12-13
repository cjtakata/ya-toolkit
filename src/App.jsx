import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import LoginScreen from './components/LoginScreen.jsx'
import PeopleList from './components/PeopleList.jsx'
import DetailPanel from './components/DetailPanel.jsx'
import TabBar, { NAV_TABS } from './components/TabBar.jsx'
import useSwipeTabs, { trackStyle } from './components/useSwipeTabs.js'
import Sheet from './components/Sheet.jsx'
import QuickSearch from './components/QuickSearch.jsx'
import { LIST_META } from './components/listMeta.js'

import HomeTab, { inCrew } from './components/HomeTab.jsx'
import ProfileTab from './components/ProfileTab.jsx'
import ServicesTab from './components/ServicesTab.jsx'
import HelpGuide from './components/HelpGuide.jsx'
import GestureTour from './components/GestureTour.jsx'
import TeamStats from './components/TeamStats.jsx'
import CrewCoverage from './components/CrewCoverage.jsx'
import LeaderNotifications from './components/LeaderNotifications.jsx'
import Attendance from './components/Attendance.jsx'
import { MINISTRY } from '../ministry.config.js'
import { Eye } from 'lucide-react'
import InstallPage from './components/InstallPage.jsx'
import { INSTALL_PATH, isStandalone } from './components/install.js'
import { badgeCount } from './components/badgeCount.js'
import { setIconBadge, syncDeviceCrew } from './components/pushClient.js'
import useAutoRefresh from './components/useAutoRefresh.js'
import { keepSame } from './components/freshness.js'

// On the home-screen app the page starts below iOS's opaque status bar, which is
// tinted the page color and so looks like part of the screen. Padding the bottom
// by that height centers the logo on the whole phone, not just the page under it.
function statusBarOffset() {
  if (!isStandalone()) return 0
  const gap = window.screen.height - window.innerHeight
  return gap > 0 && gap < 80 ? gap : 0   // portrait status bar only; ignore anything odd
}

function LoadingScreen({ label, progress }) {
  return (
    <div className="loading-screen" style={{ paddingBottom: statusBarOffset() }}>
      <div className="loading-logo">
        <img src="/ya.svg" alt="YA Toolkit" />
      </div>
      <div className="loading-bar-track">
        <div className="loading-bar-fill" style={{ width: `${progress}%` }} />
      </div>
      <div className="loading-label">{label}</div>
    </div>
  )
}

export default function App() {
  // Guest links (/p/<id>) are served with their own link preview (vercel.json);
  // in the app they just open that person.
  const guestLink = window.location.pathname.match(/^\/p\/(\d+)\/?$/)
  if (guestLink) { window.history.replaceState(null, '', `/people#/person/${guestLink[1]}`); document.title = 'YA Toolkit' }

  // /install: the shareable "add to your home screen" page, no sign-in needed.
  // Opened from the home screen itself, it just goes into the app.
  if (window.location.pathname === INSTALL_PATH) {
    if (!isStandalone()) return <InstallPage />
    window.history.replaceState(null, '', '/people'); document.title = 'YA Toolkit'
  }
  return <SignedInGate />
}

function SignedInGate() {
  const [user, setUser]           = useState(null)
  const [authLoading, setAuthLoading] = useState(true)

  useEffect(() => {
    fetch('/api/me')
      .then(r => r.ok ? r.json() : null)
      .then(data => { setUser(data); setAuthLoading(false) })
      .catch(() => setAuthLoading(false))
  }, [])

  if (authLoading) return <LoadingScreen label="Checking authentication…" progress={20} />
  if (!user) return <LoginScreen />

  return <AuthenticatedApp user={user} onUserChange={u => setUser(prev => ({ ...prev, ...u }))} onLogout={() => setUser(null)} />
}

// URL hash routes: #/home · #/search · #/services · #/profile (the four tabs)
// · #/services/<planId>[/team] (a service's page, in the Services tab)
// · #/help (the guide) · #/team #/crews #/notifs #/attendance (sheets over
// Profile, admins)
// · #/person/<id> (over the current tab). /help redirects to #/help (vercel.json).
const TABS = NAV_TABS.map(t => t.key)
// Sheets that open from the Profile tab; opened from a link, they open over it.
const PROFILE_SHEETS = ['help', 'team', 'crews', 'notifs', 'attendance']
function parseHashId() {
  const m = window.location.hash.match(/^#\/person\/(.+)$/)
  return m ? m[1] : null
}
function parseHashTab() {
  const m = window.location.hash.match(/^#\/(home|search|services|profile|help|team|crews|notifs|attendance)$/)
  if (m) return m[1]
  return parseHashService() ? 'services' : null
}
// #/services/<planId>, …/team or …/comments → { id, view }
function parseHashService() {
  const m = window.location.hash.match(/^#\/services\/(\d+)(?:\/(team|comments))?$/)
  return m ? { id: m[1], view: m[2] || 'order' } : null
}

// Filter links like /people?card=waiting&crew=college open the Search tab pre-filtered.
function readUrlPreset() {
  const q = new URLSearchParams(window.location.search)
  const card = q.get('card'), crew = q.get('crew'), status = q.get('status')
  if (!card && !crew && !status) return null
  return { card, crew, status, n: 0 }
}

function AuthenticatedApp({ user, onUserChange, onLogout }) {
  const [people, setPeople]           = useState([])
  const [loading, setLoading]         = useState(true)
  const [error, setError]             = useState(null)
  const [selectedId, setSelectedId]   = useState(parseHashId)
  const [crewOptions, setCrewOptions]     = useState([])
  const [statusOptions, setStatusOptions] = useState([])
  const [preset, setPreset]           = useState(readUrlPreset)
  const [tab, setTab]                 = useState(() => {
    const t = parseHashTab()
    if (TABS.includes(t)) return t
    if (PROFILE_SHEETS.includes(t)) return 'profile'
    return readUrlPreset() ? 'search' : 'home'
  })
  // The service whose page is open in the Services tab, and its Order/Team tab
  const [service, setService]         = useState(parseHashService)
  const [helpOpen, setHelpOpen]       = useState(() => parseHashTab() === 'help')
  const [teamOpen, setTeamOpen]       = useState(() => parseHashTab() === 'team')
  const [crewsOpen, setCrewsOpen]     = useState(() => parseHashTab() === 'crews')
  const [notifsOpen, setNotifsOpen]   = useState(() => parseHashTab() === 'notifs')
  const [attOpen, setAttOpen]         = useState(() => parseHashTab() === 'attendance')
  const currentUser = user.global_name || user.username || 'Leader'

  // The page itself never scrolls while signed in (see html.app-shell in index.css)
  useEffect(() => {
    document.documentElement.classList.add('app-shell')
    return () => document.documentElement.classList.remove('app-shell')
  }, [])

  // "My crew" preference: a manual pick (saved per-device) wins; otherwise fall
  // back to the crew from the leader's PCO Crew field; otherwise All crews.
  const [myCrew, setMyCrew] = useState(() => {
    const saved = localStorage.getItem('ya_my_crew')
    if (saved) return saved
    const roleCrew = (user.crews || []).filter(c => c !== '*')
    return roleCrew.length === 1 ? roleCrew[0] : 'all'
  })

  function chooseCrew(key) {
    setMyCrew(key)
    localStorage.setItem('ya_my_crew', key)
  }

  // Connection-card follow-ups (PCO workflow cards) — see api/cards.js
  const [cards, setCards]               = useState([])
  const [cardsLoading, setCardsLoading] = useState(true)
  const [cardsError, setCardsError]     = useState(false)
  const [busyCard, setBusyCard]         = useState(null)

  // quiet: a background refresh. No loading state, and a failure keeps what's
  // on screen (and rejects, so the "Updated …" line doesn't move on).
  const loadCards = useCallback((fresh = false, quiet = false) => {
    if (!quiet) setCardsLoading(true)
    const got = fetch('/api/cards' + (fresh ? '?fresh=1' : ''))
      .then(r => r.ok ? r.json() : Promise.reject(new Error('cards')))
      .then(data => { setCards(prev => keepSame(prev, Array.isArray(data) ? data : [])); setCardsError(false) })
    if (quiet) return got
    return got.catch(() => setCardsError(true)).finally(() => setCardsLoading(false))
  }, [])

  // Unread @mentions of me and new notes on my crew's guests (Home's "Needs
  // you" + icon badge) — see api/_lib/push.js and docs/needs-you.md
  const [mentions, setMentions] = useState([])
  const loadMentions = useCallback(() => fetch('/api/notes?mentions=1')
    .then(r => (r.ok ? r.json() : []))
    .then(data => setMentions(prev => keepSame(prev, Array.isArray(data) ? data : [])))
    .catch(() => {}), [])

  // Requests to serve waiting on my answer: the upcoming YA services where
  // Planning Center has asked me and I haven't said yes or no (api/_lib/services.js,
  // me.asked). Home's "Needs you" lists them; the Services tab shows how many.
  const [asks, setAsks] = useState([])
  const loadAsks = useCallback((fresh = false) => fetch('/api/meta?services=1' + (fresh ? '&fresh=1' : ''))
    .then(r => (r.ok ? r.json() : Promise.reject(new Error('services'))))
    .then(list => setAsks(prev => keepSame(prev, Array.isArray(list) ? list.flatMap(s => (s.me?.asked || []).map(a => ({
      ...a, planId: s.id, startsAt: s.startsAt, title: s.title,
    }))) : []))), [])

  // First load; after that the app keeps itself up to date (useAutoRefresh below).
  useEffect(() => {
    loadCards(); loadMentions(); loadAsks().catch(() => {})
  }, [loadCards, loadMentions, loadAsks])

  // extra: { leaderId } for an admin's 'assign'
  async function handleCardAction(card, action, extra = {}) {
    setBusyCard(card.cardId)
    try {
      const res = await fetch('/api/cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...extra, cardId: card.cardId, action }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `Something went wrong (HTTP ${res.status})`)
    } finally {
      await loadCards(true)   // refresh even on a conflict, so the screen shows who has them
      setBusyCard(null)
    }
  }
  function claimFromList(card) {
    handleCardAction(card, 'claim').catch(err => alert(err.message))
  }

  // Re-pull cards, people, mentions and requests to serve in the background,
  // swapping in only what changed, so the screen never reloads or jumps.
  // Automatic refreshes use the server's short cache (20–60 s, shared by all
  // leaders, so open phones don't hammer Planning Center); a tap on the
  // "Updated …" line asks for fresh data.
  const [updatedAt, setUpdatedAt] = useState(null)
  const refreshAll = useCallback(async (fresh = false) => {
    const q = fresh ? '?fresh=1' : ''
    const [cardsR, , , peopleR] = await Promise.allSettled([
      loadCards(fresh, true),
      loadMentions(),
      loadAsks(fresh).catch(() => {}),
      fetch('/api/people' + q).then(r => r.ok ? r.json() : Promise.reject(new Error('people')))
        .then(data => { if (Array.isArray(data)) setPeople(prev => keepSame(prev, data)) }),
    ])
    if (cardsR.status === 'rejected' || peopleR.status === 'rejected') throw new Error("Couldn't refresh")
    setUpdatedAt(Date.now())
  }, [loadCards, loadMentions, loadAsks])
  const refreshNow = useCallback(() => refreshAll(true), [refreshAll])

  const [loadProgress, setLoadProgress] = useState(30)
  const [loadLabel, setLoadLabel]       = useState('Loading people…')

  useEffect(() => {
    // Animate to 60% while waiting for the people fetch
    const t = setTimeout(() => setLoadProgress(60), 400)

    fetch('/api/people')
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(data => {
        setPeople(data)
        setUpdatedAt(Date.now())
        setLoadProgress(100)
        setTimeout(() => setLoading(false), 300)
      })
      .catch(() => { setError('Failed to load people from PCO.'); setLoading(false) })

    fetch('/api/meta')
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (data?.crewOptions)   setCrewOptions(data.crewOptions)
        if (data?.statusOptions) setStatusOptions(data.statusOptions)
        setLoadLabel('Almost ready…')
        setLoadProgress(prev => Math.max(prev, 80))
      })
      .catch(() => {})

    return () => clearTimeout(t)
  }, [])

  // Keep the URL hash in sync: opening a person pushes history (so Back closes
  // it); switching tabs just replaces the hash. Query-string filters are dropped
  // once applied so a reload doesn't re-apply them.
  // Opening a service's page pushes one history entry, so the browser's Back
  // returns to the list. "< Services" closes the page in place: it doesn't
  // step back through history, which may hold a person sheet opened from the
  // page in between (that used to reopen the sheet).
  const pushedService = useRef(parseHashService()?.id || null)   // the service page that has its own entry
  const closeService = useCallback(() => setService(null), [])
  // The open service's comment count, for Comments in the bottom bar.
  const [serviceComments, setServiceComments] = useState({ id: null, count: 0 })
  const onServiceComments = useCallback((id, count) => setServiceComments(prev =>
    prev.id === id && prev.count === count ? prev : { id, count }), [])
  useEffect(() => {
    const tabHash = tab === 'services' && service ? `#/services/${service.id}${service.view === 'order' ? '' : `/${service.view}`}` : `#/${tab}`
    const newHash = selectedId ? `#/person/${selectedId}` : helpOpen ? '#/help' : teamOpen ? '#/team' : crewsOpen ? '#/crews' : notifsOpen ? '#/notifs' : attOpen ? '#/attendance' : tabHash
    if (!service) pushedService.current = null
    if (window.location.hash === newHash && !window.location.search) return
    const url = window.location.pathname + newHash
    const openingService = tab === 'services' && service && !selectedId && pushedService.current !== service.id
    if (openingService) pushedService.current = service.id
    if ((selectedId && parseHashId() !== selectedId) || openingService) history.pushState(null, '', url)
    else history.replaceState(null, '', url)
  }, [selectedId, tab, service, helpOpen, teamOpen, crewsOpen, notifsOpen, attOpen])

  // Handle browser back/forward
  useEffect(() => {
    function onPop() {
      setSelectedId(parseHashId())
      const t = parseHashTab()
      if (t === 'services') {
        const svc = parseHashService()
        pushedService.current = svc?.id || null
        setService(svc)
      }
      setHelpOpen(t === 'help')
      setTeamOpen(t === 'team')
      setCrewsOpen(t === 'crews')
      setNotifsOpen(t === 'notifs')
      setAttOpen(t === 'attendance')
      if (TABS.includes(t)) setTab(t)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // A request to serve on Home opens that service's Team tab.
  function openAsk(planId) {
    setSelectedId(null)
    setService({ id: String(planId), view: 'team' })
    setTab('services')
  }

  // A service comment on Home (a mention, a reply, or new comments) opens
  // that service's Comments tab.
  function openComments(planId) {
    setSelectedId(null)
    setService({ id: String(planId), view: 'comments' })
    setTab('services')
  }

  function changeTab(t) {
    if (!TABS.includes(t)) return
    setSelectedId(null)
    // Tapping Services again while a service is open goes back to the list
    if (t === 'services' && tab === 'services' && service) closeService()
    setTab(t)
  }

  // Swipe left/right on the page body to move between Home, People, Services and Profile,
  // in the same order as the bottom tab bar. The pages stay drawn side by side,
  // so swipes and taps slide straight to a page that's already there.
  const swipeRef = useSwipeTabs({ tabs: TABS, tab, enabled: !loading, onSwipe: changeTab })
  const tabViewProps = t => ({
    className: 'tab-view',
    'aria-hidden': tab === t ? undefined : true,
    inert: tab === t ? undefined : '',     // off-screen page: no focus, no taps
  })


  // Quick search: pull down on Home, People or Services, or ⌘K / Ctrl+K / "/".
  const quickSearchRef = useRef(null)
  const [searching, setSearching] = useState(false)
  const openQuickSearch = useCallback(() => {
    quickSearchRef.current?.open()
    tourSignal.current?.('search')
  }, [])

  // Gestures tour (Profile → Gestures tour): runs over the real Home page.
  // A pull to search tells it through tourSignal; swipes show up as tab changes.
  const [touring, setTouring] = useState(false)
  const tourSignal = useRef(null)
  const endTour = useCallback(() => setTouring(false), [])
  function startTour() {
    setSelectedId(null)
    setTab('home')
    setTouring(true)
  }
  useEffect(() => {
    function onKey(e) {
      const typing = e.target.closest?.('input, textarea, select, [contenteditable="true"]')
      if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey)) {
        e.preventDefault()
        openQuickSearch()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [openQuickSearch])

  // From Home: jump to Search with a filter applied
  function openSearch(filter) {
    setPreset(prev => ({ ...filter, n: (prev?.n || 0) + 1 }))
    changeTab('search')
  }

  // Card guests may not have a YA Status that puts them on the People list yet —
  // fold them in so they're searchable and their profile opens.
  // One card per person: their CURRENT card. Someone who re-enters the workflow
  // gets a new card, so an open card (waiting/claimed) wins over a completed
  // one; otherwise the newest. Older cards show up in the profile's history feed.
  const currentCards = useMemo(() => {
    const best = {}
    const rank = c => (c.state === 'contacted' ? 0 : 1)
    for (const c of cards) {
      const b = best[c.personId]
      if (!b || rank(c) > rank(b) || (rank(c) === rank(b) && (c.submittedAt || '') > (b.submittedAt || ''))) best[c.personId] = c
    }
    return Object.values(best)
  }, [cards])
  const cardsByPerson = useMemo(() => Object.fromEntries(currentCards.map(c => [c.personId, c])), [currentCards])
  const allPeople = useMemo(() => {
    const ids = new Set(people.map(p => p.id))
    const extra = currentCards.filter(c => !ids.has(c.personId)).map(c => c.person)
    return extra.length ? [...people, ...extra].sort((a, b) => a.name.localeCompare(b.name)) : people
  }, [people, currentCards])

  const waitingCount = useMemo(() => currentCards.filter(c =>
    c.state === 'waiting' && inCrew(c, myCrew)).length, [currentCards, myCrew])

  // App-icon badge: guests waiting on me + unread mentions and crew notes +
  // requests to serve waiting on my answer, the same number as Home's "Needs
  // you" (and the rule the server uses in pushes).
  useEffect(() => {
    if (cardsLoading || cardsError) return
    setIconBadge(badgeCount(currentCards, { crew: myCrew, me: currentUser }) + mentions.length + asks.length)
  }, [currentCards, myCrew, currentUser, cardsLoading, cardsError, mentions, asks])

  // Opening a guest marks my mentions and crew notes about them as read.
  useEffect(() => {
    if (!selectedId || !mentions.some(m => String(m.personId) === String(selectedId))) return
    setMentions(prev => prev.filter(m => String(m.personId) !== String(selectedId)))
    fetch('/api/notes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'read', personId: selectedId }),
    }).then(r => (r.ok ? r.json() : null)).then(left => { if (Array.isArray(left)) setMentions(left) }).catch(() => {})
  }, [selectedId, mentions])
  // Keep this device's crew (for badges sent with pushes) in step with the picker.
  const firstCrew = useRef(true)
  useEffect(() => {
    if (firstCrew.current) { firstCrew.current = false; return }
    syncDeviceCrew(myCrew)
  }, [myCrew])

  // People opened from a service's Team list who aren't on the YA list
  const [extraPeople, setExtraPeople] = useState({})
  function openServicePerson(id, person) {
    if (person && !allPeople.some(p => p.id === id)) setExtraPeople(prev => ({ ...prev, [id]: person }))
    setSelectedId(id)
  }
  const selectedPerson = allPeople.find(p => p.id === selectedId) ?? extraPeople[selectedId] ?? null
  // YA Leaders: anyone can @mention them in notes; admins also assign guests to them
  const leaders = useMemo(
    () => people.filter(p => p.status === MINISTRY.statuses.leader).map(p => ({ id: p.id, name: p.name, crewLabel: LIST_META[p.list]?.crew })),
    [people],
  )

  // Phones show a person in a slide-up sheet; wider screens use the side panel.
  const [isPhone, setIsPhone] = useState(() => window.matchMedia('(max-width: 700px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 700px)')
    const on = () => setIsPhone(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  // Keep showing the last person while the sheet slides away
  const lastPersonRef = useRef(null)
  if (selectedPerson) lastPersonRef.current = selectedPerson
  const sheetPerson = selectedPerson || lastPersonRef.current

  async function handleSave(id, body) {
    const res = await fetch(`/api/person/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const updated = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(updated.error || `Save failed (HTTP ${res.status})`)
    setPeople(prev => prev.map(p => p.id === id ? { ...p, ...updated } : p))
    setCards(prev => prev.map(c => c.personId === id ? { ...c, person: { ...c.person, ...updated } } : c))
    return updated
  }

  // Nickname, photo or text message → the leader's own PCO profile (see api/me.js)
  async function saveProfile(change) {
    const res = await fetch('/api/me', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(change),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || `Couldn't save (HTTP ${res.status})`)
    if ('nickname' in change)    onUserChange({ nickname: data.nickname })
    if ('photo' in change)       onUserChange({ avatar: data.avatar })
    if ('textMessage' in change) onUserChange({ textMessage: data.textMessage })
  }

  async function handleLogout() {
    await fetch('/api/auth/logout')
    onLogout()
  }

  // Keep everything up to date by itself: on opening or coming back to the app,
  // on switching tabs, and every minute or so. It holds off while a sheet is
  // open (a person on a phone, a Profile sheet, quick search) and catches up
  // when it closes.
  const sheetOpen = (isPhone && !!selectedId) || helpOpen || teamOpen || crewsOpen || notifsOpen || attOpen || searching
  useAutoRefresh({ refresh: refreshAll, updatedAt, paused: loading || sheetOpen, kick: tab })

  if (loading) return <LoadingScreen label={loadLabel} progress={loadProgress} />

  const detailProps = person => ({
    person,
    crewOptions, statusOptions, currentUser, leaders,
    textTemplate: user.textMessage || '',
    leaderFirst:  user.nickname || currentUser.split(' ')[0],
    card:         person ? cardsByPerson[person.id] || null : null,
    onCardAction: handleCardAction,
    isAdmin:      !!user.isAdmin,
    readOnly:     !!user.viewOnly,
    backLabel:    NAV_TABS.find(t => t.key === tab)?.label || 'Home',
    onClose:      () => setSelectedId(null),
    onSave:       handleSave,
  })

  return (
    <div className="app-screen">
      <div className="status-strip" aria-hidden="true" />
      {user.viewOnly && (
        <div className="viewonly-bar" role="note"><Eye size={14} /> View-only access: you can look around, leave notes and @mention leaders, but other changes are turned off.</div>
      )}
      <div className="app-body">
        <div className="tab-pager" ref={swipeRef}>
        <div className="tab-track" style={trackStyle(TABS.indexOf(tab))}>
        <div {...tabViewProps('home')}>
          <HomeTab
            greetName={user.nickname || currentUser.split(' ')[0]}
            cards={currentCards}
            cardsLoading={cardsLoading}
            cardsError={cardsError}
            onRefresh={() => loadCards(true)}
            updatedAt={updatedAt}
            onRefreshNow={refreshNow}
            onPullSearch={openQuickSearch}
            onClaim={user.viewOnly ? null : claimFromList}
            busyCard={busyCard}
            myCrew={myCrew}
            currentUser={currentUser}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onSeeAll={openSearch}
            unread={mentions}
            asks={asks}
            onOpenAsk={openAsk}
            onOpenComments={openComments}
          />
        </div>
        {/* Search stays mounted so filters survive switching tabs */}
        <div {...tabViewProps('search')}>
          <PeopleList
            people={allPeople}
            cardsByPerson={cardsByPerson}
            loading={loading}
            error={error}
            statusOptions={statusOptions}
            myCrew={myCrew}
            preset={preset}
            selectedId={selectedId}
            onSelect={setSelectedId}
            currentUser={currentUser}
            updatedAt={updatedAt}
            onRefreshNow={refreshNow}
            onPullSearch={openQuickSearch}
          />
        </div>
        <div {...tabViewProps('services')}>
          <ServicesTab
            active={tab === 'services'}
            serviceId={service?.id || null}
            view={service?.view || 'order'}
            onOpenService={id => setService({ id, view: 'order' })}
            onAnswered={() => loadAsks(true).catch(() => {})}
            onBack={closeService}
            onView={v => setService(prev => prev && { ...prev, view: v })}
            onCommentCount={onServiceComments}
            onOpenPerson={openServicePerson}
            onPullSearch={openQuickSearch}
            currentUserId={user.id}
            currentUser={currentUser}
            viewOnly={!!user.viewOnly}
            leaders={leaders}
            unread={mentions}
            onCommentsRead={left => setMentions(prev => keepSame(prev, Array.isArray(left) ? left : prev))}
          />
        </div>
        <div {...tabViewProps('profile')}>
          <div className="home-scroll">
            <div className="home-inner">
              <header className="section-head"><h1 className="section-title">Profile</h1></header>
              <ProfileTab onOpenHelp={() => setHelpOpen(true)}
                onOpenGestures={startTour}
                onOpenTeam={user.isAdmin ? () => setTeamOpen(true) : null}
                onOpenCrews={user.isAdmin ? () => setCrewsOpen(true) : null}
                onOpenNotifs={user.isAdmin ? () => setNotifsOpen(true) : null}
                onOpenAttendance={user.isAdmin ? () => setAttOpen(true) : null}
                user={user} myCrew={myCrew} onChooseCrew={chooseCrew} onLogout={handleLogout}
                onSaveMessage={textMessage => saveProfile({ textMessage })} onSaveProfile={saveProfile} />
            </div>
          </div>
        </div>
        </div>
        <TabBar tab={tab} onChange={changeTab} user={user} badge={waitingCount} serviceBadge={asks.length}
          service={tab === 'services' && service ? {
            view: service.view,
            onView: v => setService(prev => prev && { ...prev, view: v }),
            onBack: closeService,
            count: String(serviceComments.id) === String(service.id) ? serviceComments.count : 0,
            fresh: mentions.some(m => m.type === 'service-comment' && String(m.planId) === String(service.id)),
          } : null} />
        </div>
        {!isPhone && <DetailPanel {...detailProps(selectedPerson)} />}
      </div>
      {touring && <GestureTour tab={tab} signal={tourSignal} onEnd={endTour} />}
      <QuickSearch ref={quickSearchRef} people={allPeople} cardsByPerson={cardsByPerson}
        currentUser={currentUser} onSelect={setSelectedId} onOpenChange={setSearching} />
      {isPhone && (
        <Sheet open={!!selectedPerson} tall onClose={() => setSelectedId(null)}>
          <DetailPanel variant="sheet" {...detailProps(sheetPerson)} />
        </Sheet>
      )}
      <Sheet open={helpOpen} title="How it works" tall onClose={() => setHelpOpen(false)}>
        <HelpGuide isAdmin={!!user.isAdmin} />
      </Sheet>
      {user.isAdmin && (
        <Sheet open={teamOpen} title="Leader reach-outs" tall onClose={() => setTeamOpen(false)}>
          {teamOpen && <TeamStats leaders={people.filter(p => p.status === MINISTRY.statuses.leader)}
            onOpenPerson={id => { setTeamOpen(false); setSelectedId(id) }} />}
        </Sheet>
      )}
      {user.isAdmin && (
        <Sheet open={notifsOpen} title="Leader notifications" tall onClose={() => setNotifsOpen(false)}>
          {notifsOpen && <LeaderNotifications people={people} />}
        </Sheet>
      )}
      {user.isAdmin && (
        <Sheet open={attOpen} title="Attendance" tall onClose={() => setAttOpen(false)}>
          {attOpen && <Attendance people={people} loading={loading}
            onOpenPerson={id => { setAttOpen(false); setSelectedId(id) }} />}
        </Sheet>
      )}
      {user.isAdmin && (
        <Sheet open={crewsOpen} title="Crew leaders" tall onClose={() => setCrewsOpen(false)}>
          {crewsOpen && <CrewCoverage people={people} cards={currentCards} loading={loading} />}
        </Sheet>
      )}
    </div>
  )
}
