import usePullToSearch from './usePullToSearch.jsx'
import UpdatedLine from './UpdatedLine.jsx'
import { useMemo, useState } from 'react'
import { UserRoundSearch, Hand, Clock, MessageCircleHeart, PartyPopper, RefreshCw, AtSign, AlarmClock, MessageSquareText, CheckCheck, CalendarCheck, MessagesSquare } from 'lucide-react'
import CardRow from './CardRow.jsx'
import InstallBanner from './InstallBanner.jsx'
import { inCrew } from './badgeCount.js'
import { timeAgo } from './cardMeta.js'
import { CREW_LABEL } from './listMeta.js'
import { needsYou } from './needsYou.js'
import { howLong } from './overdue.js'
import { dateTitle, timeOf } from './servicesFormat.js'

const PREVIEW = 6


function greeting() {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

export { inCrew }

const byOldest = key => (a, b) => (a[key] || '').localeCompare(b[key] || '')
const byNewest = key => (a, b) => (b[key] || '').localeCompare(a[key] || '')

// Home: connection-card follow-up for the leader's crew.
//   Who filled out a card → who claimed them → have they been texted?
export default function HomeTab({
  greetName, cards, cardsError, cardsLoading, onRefresh, myCrew = 'all', currentUser,
  selectedId, onSelect, onSeeAll, onClaim, busyCard, updatedAt, onRefreshNow, onPullSearch, unread = [],
  asks = [], onOpenAsk, onOpenComments,
}) {
  const ptr = usePullToSearch(onPullSearch)
  const [showAllDone, setShowAllDone] = useState(false)
  const [showAllNeeds, setShowAllNeeds] = useState(false)

  // "Needs you": what's waiting on this leader right now (docs/needs-you.md)
  const needs = useMemo(() => needsYou({ cards, unread, asks, me: currentUser, crew: myCrew }),
    [cards, unread, asks, currentUser, myCrew])

  // What Home shows for the chosen crew: that crew's guests, plus guests with no
  // crew yet (otherwise nobody's Home shows them), plus anyone this leader claimed
  // or texted, whatever their crew. Your own guests never drop off your Home.
  const s = useMemo(() => {
    const isMine = c => (c.state === 'claimed' && c.claimedBy === currentUser) ||
                        (c.state === 'contacted' && c.contactedBy === currentUser)
    const shown  = c => isMine(c) || inCrew(c, myCrew)
    const scoped = cards.filter(shown)
    const waiting   = scoped.filter(c => c.state === 'waiting').sort(byOldest('submittedAt'))
    const claimed   = scoped.filter(c => c.state === 'claimed')
    const mine      = claimed.filter(c => c.claimedBy === currentUser).sort(byOldest('claimedAt'))
    const others    = claimed.filter(c => c.claimedBy !== currentUser).sort(byOldest('claimedAt'))
    const contacted = scoped.filter(c => c.state === 'contacted').sort(byNewest('contactedAt'))
    return { waiting, mine, others, contacted }
  }, [cards, myCrew, currentUser])

  const crewLabel = myCrew && myCrew !== 'all' ? CREW_LABEL[myCrew] : 'All crews'
  const first     = (currentUser || '').split(' ')[0] || 'there'
  const jump = id => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  const row = c => (
    <CardRow key={c.cardId} card={c} currentUser={currentUser}
      selected={c.personId === selectedId} onOpen={() => onSelect(c.personId)}
      onClaim={onClaim} busy={busyCard === c.cardId} />
  )

  return (
    <div className="home-scroll" ref={ptr.ref}>
      {ptr.indicator}
      <div className="home-inner">
        <header className="section-head">
          <h1 className="section-title">{greeting()}, {greetName || first}</h1>
          <UpdatedLine at={updatedAt} onRefresh={onRefreshNow} />
        </header>

        <InstallBanner />

        <section className="home-section" id="home-needs">
          <div className="home-section-head">
            <h2>Needs you{needs.length ? ` · ${needs.length}` : ''}</h2>
            {needs.length > PREVIEW && (
              <button className="home-link" onClick={() => setShowAllNeeds(v => !v)}>
                {showAllNeeds ? 'Show less' : `Show all ${needs.length}`}
              </button>
            )}
          </div>
          {needs.length === 0 ? (
            <div className="home-empty home-empty-quiet needs-empty">
              {cardsLoading && !cards.length
                ? <div><span>Checking what needs you…</span></div>
                : cardsError
                ? <div><span>Couldn't check connection cards right now.</span></div>
                : <><CheckCheck size={18} /><div><span>You're all caught up.</span></div></>}
            </div>
          ) : (
            <ul className="mention-list needs-list">
              {(showAllNeeds ? needs : needs.slice(0, PREVIEW)).map(item => (
                <li key={item.key}>
                  <NeedRow item={item} onOpen={() => item.kind === 'serve' ? onOpenAsk?.(item.planId)
                    : item.kind.startsWith('svc-') ? onOpenComments?.(item.planId) : onSelect(item.personId)} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="stat-grid">
          <button className="stat stat-amber" onClick={() => jump('home-waiting')}>
            <UserRoundSearch size={18} />
            <span className="stat-num">{s.waiting.length}</span>
            <span className="stat-label">Not claimed</span>
          </button>
          <button className="stat stat-indigo" onClick={() => jump('home-mine')}>
            <Hand size={18} />
            <span className="stat-num">{s.mine.length}</span>
            <span className="stat-label">Yours to text</span>
          </button>
          <button className="stat" onClick={() => jump('home-others')}>
            <Clock size={18} />
            <span className="stat-num">{s.others.length}</span>
            <span className="stat-label">Claimed by others</span>
          </button>
          <button className="stat stat-green" onClick={() => jump('home-done')}>
            <MessageCircleHeart size={18} />
            <span className="stat-num">{s.contacted.length}</span>
            <span className="stat-label">Texted · 30 days</span>
          </button>
        </div>

        {cardsError && (
          <div className="home-error">
            Couldn't load connection cards from Planning Center.
            <button className="home-link" onClick={onRefresh}><RefreshCw size={13} /> Try again</button>
          </div>
        )}

        <section className="home-section" id="home-waiting">
          <div className="home-section-head">
            <h2>New cards · not claimed</h2>
            {s.waiting.length > PREVIEW && (
              <button className="home-link" onClick={() => onSeeAll({ card: 'waiting' })}>See all {s.waiting.length}</button>
            )}
          </div>
          {cardsLoading && !cards.length ? (
            <div className="home-empty home-empty-quiet"><div><span>Loading connection cards…</span></div></div>
          ) : s.waiting.length === 0 ? (
            <div className="home-empty">
              <PartyPopper size={22} />
              <div>
                <strong>Every new card has a leader.</strong>
                <span>Nobody{crewLabel === 'All crews' ? '' : ` in ${crewLabel}`} is waiting to be claimed.</span>
              </div>
            </div>
          ) : (
            <div className="home-list">{s.waiting.slice(0, PREVIEW).map(row)}</div>
          )}
        </section>

        <section className="home-section" id="home-mine">
          <div className="home-section-head"><h2>Yours to text</h2></div>
          {s.mine.length === 0 ? (
            <div className="home-empty home-empty-quiet">
              <div>
                <strong>Nobody waiting on you.</strong>
                <span>Claim someone above, then text them from their profile.</span>
              </div>
            </div>
          ) : (
            <div className="home-list">{s.mine.map(row)}</div>
          )}
        </section>

        <section className="home-section" id="home-others">
          <div className="home-section-head"><h2>Claimed by others · not texted yet</h2></div>
          {s.others.length === 0 ? (
            <div className="home-empty home-empty-quiet"><div><span>No guests waiting on another leader.</span></div></div>
          ) : (
            <div className="home-list">{s.others.map(row)}</div>
          )}
        </section>

        <section className="home-section" id="home-done">
          <div className="home-section-head">
            <h2>Texted · last 30 days</h2>
            {s.contacted.length > PREVIEW && (
              <button className="home-link" onClick={() => setShowAllDone(v => !v)}>
                {showAllDone ? 'Show less' : `Show all ${s.contacted.length}`}
              </button>
            )}
          </div>
          {s.contacted.length === 0 ? (
            <div className="home-empty home-empty-quiet"><div><span>No guests texted in the last 30 days yet.</span></div></div>
          ) : (
            <div className="home-list">{(showAllDone ? s.contacted : s.contacted.slice(0, PREVIEW)).map(row)}</div>
          )}
        </section>
      </div>
    </div>
  )
}

const firstName = name => (name || 'Someone').split(' ')[0]

// One row of "Needs you". Tapping it opens the guest (or, for a request to
// serve, that service's Team tab, where you can answer it; for a service
// comment, that service's Comments tab).
function NeedRow({ item, onOpen }) {
  const now = Date.now()
  const crew = CREW_LABEL[item.crew] || 'Needs a crew'
  let Icon = AtSign, tone = '', text, sub = null, time = timeAgo(item.at)
  if (item.kind === 'overdue') {
    Icon = AlarmClock; tone = 'need-urgent'; time = null
    text = item.mine
      ? <>Follow up with <b>{item.guest}</b></>
      : <><b>{item.guest}</b> still needs a leader</>
    sub = item.mine
      ? `You claimed them ${howLong(item.at, now)} ago and haven't texted yet`
      : `${crew} · waiting ${howLong(item.at, now)} for a claim`
  } else if (item.kind === 'serve') {
    Icon = CalendarCheck; tone = 'need-serve'; time = null
    text = <>Asked to serve: <b>{[item.team, item.position].filter(Boolean).join(' · ') || 'a YA team'}</b></>
    sub = `${dateTitle(item.startsAt)}${timeOf(item.startsAt) ? ` at ${timeOf(item.startsAt)}` : ''} · tap to answer`
  } else if (item.kind === 'mention') {
    text = <><b>{firstName(item.author)}</b> mentioned you on <b>{item.guest}</b></>
    sub = item.quote ? `“${item.quote}”` : null
  } else if (item.kind === 'svc-mention') {
    Icon = item.reply ? MessagesSquare : AtSign
    text = item.reply
      ? <><b>{firstName(item.author)}</b> replied to you on <b>{item.service || 'a service'}</b></>
      : <><b>{firstName(item.author)}</b> mentioned {item.via && item.via !== 'you' ? <b>{item.via}</b> : 'you'} on <b>{item.service || 'a service'}</b></>
    sub = item.quote ? `“${item.quote}”` : null
  } else if (item.kind === 'svc-comment') {
    Icon = MessagesSquare; tone = 'need-note'
    text = item.count > 1
      ? <>{item.count} new comments on <b>{item.service || 'a service'}</b></>
      : <><b>{firstName(item.author)}</b> commented on <b>{item.service || 'a service'}</b></>
    sub = item.quote ? `${item.count > 1 ? `${firstName(item.author)}: ` : ''}“${item.quote}”` : null
  } else if (item.kind === 'claimed') {
    Icon = Hand
    text = <>Text <b>{item.guest}</b></>
    sub = "You claimed them. Text them, or release them so another leader can."
  } else if (item.kind === 'new') {
    Icon = UserRoundSearch; tone = 'need-new'
    text = <><b>{item.guest}</b> filled out a card</>
    sub = `${crew} · not claimed yet`
  } else {
    Icon = MessageSquareText; tone = 'need-note'
    text = item.count > 1
      ? <>{item.count} new notes on <b>{item.guest}</b></>
      : <><b>{firstName(item.author)}</b> left a note on <b>{item.guest}</b></>
    sub = item.quote ? `${item.count > 1 ? `${firstName(item.author)}: ` : ''}“${item.quote}”` : null
  }
  return (
    <button className={`mention-row ${tone}`} onClick={onOpen}>
      <Icon size={16} className="mention-row-icon" />
      <span className="mention-row-body">
        <span>{text}</span>
        {sub && <span className="mention-row-quote">{sub}</span>}
      </span>
      {time && <span className="mention-row-time">{time}</span>}
    </button>
  )
}
