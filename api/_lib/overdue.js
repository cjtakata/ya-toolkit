// Daily overdue reminders: every morning at 9 AM Pacific, a push about each
// follow-up card that has sat in its step for 24 hours or more.
//
//   claimed, and the leader who claimed it is found → only that leader
//   not claimed yet                                 → that crew's leaders, the
//                                                     same ones a new guest
//                                                     reaches (see leadersFor)
//   claimed, but the claimer isn't a leader we know  → treated like not claimed
// Admins get an "admin copy" of each, as with every other push.
//
// The clock: a claimed card counts from its latest claim (a reassignment starts
// it again); a card waiting for a claim counts from when it reached that step.
// So a card claimed Thursday night isn't overdue Friday at 9 AM (under 24
// hours) and gets its first reminder Saturday at 9 AM, then every morning
// until it's texted, released and re-claimed, or removed. Snoozed cards are
// left alone. Planning Center's own "overdue" flag isn't used: it stayed
// false on cards well past their due day.
//
// Runs from Vercel Cron (vercel.json → GET /api/push with the CRON_SECRET).
// Two schedules, 16:00 and 17:00 UTC, so one of them is 9 AM Pacific in both
// summer and winter time; the other run finds it isn't 9 AM and does nothing.
// Each card is reminded once per Pacific day even if a run repeats.
import { listCards } from './cards.js'
import { peopleById } from './person.js'
import { loadLeaders } from './texting.js'
import { adminIds } from './auth.js'
import { leadersFor, withAdmins, crewForAge, sexOf } from './routing.js'
import { pushReady, pushTo, badgeContext, firstTime, startLog, saveLog } from './push.js'
import { MINISTRY } from '../../ministry.config.js'

export const OVERDUE_HOURS = 24
export const SEND_HOUR = 9   // Pacific, outside quiet hours (9 PM to 8 AM)
const TZ = MINISTRY.texting.quietHours.timeZone
const LABEL = Object.fromEntries(MINISTRY.crews.map(c => [c.key, c.label]))
const HOUR = 3_600_000, DAY = 24 * HOUR

export const hourThere = date =>
  Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(date))
export const dayThere = date => date.toLocaleDateString('en-CA', { timeZone: TZ })

// When this card's clock started (ISO time), or null.
export function overdueSince(card) {
  if (card.state === 'claimed') return card.claimedAt || card.movedToStepAt || null
  if (card.state === 'waiting') return card.movedToStepAt || card.submittedAt || null
  return null
}

// Open, not snoozed, and at least OVERDUE_HOURS in its step at `now` (ms).
export function overdueCards(cards, now) {
  return cards
    .filter(c => (c.state === 'waiting' || c.state === 'claimed') && c.stage !== 'snoozed')
    .map(c => ({ ...c, since: overdueSince(c) }))
    .filter(c => c.since && now - Date.parse(c.since) >= OVERDUE_HOURS * HOUR)
}

const sameName = (a, b) => String(a || '').trim().toLowerCase().replace(/\s+/g, ' ') === String(b || '').trim().toLowerCase().replace(/\s+/g, ' ')

// Who hears about one overdue card.
//   guest: { name, crew (crew key or null), gender }
// → { reason: 'claimed' | 'unclaimed' | 'claimer-not-found', to: leaders it's for, all: to + admins }
export function remindersFor(card, guest, leaders, admins = adminIds()) {
  let to = null, reason = 'unclaimed'
  if (card.state === 'claimed') {
    const holder = card.claimedBy && leaders.find(l => sameName(l.name, card.claimedBy))
    if (holder) { to = [holder]; reason = 'claimed' }
    else reason = 'claimer-not-found'
  }
  if (!to) to = leadersFor(leaders, guest.crew, { gender: guest.gender, admins })
  return { reason, to, all: withAdmins(leaders, to, admins) }
}

// "over a day" / "3 days"
export function howLong(since, now) {
  const days = Math.max(1, Math.floor((now - Date.parse(since)) / DAY))
  return days === 1 ? 'over a day' : `${days} days`
}

export function overdueMessage(card, guest, reason, now) {
  const ago = howLong(card.since, now)
  const first = guest.name.split(' ')[0]
  if (reason === 'claimed') return {
    title: `Follow up with ${guest.name}`,
    body: `You claimed ${first} ${ago} ago and they haven't been texted yet. Text them, or release them so another leader can.`,
    summary: `Overdue: ${guest.name} (claimed by ${card.claimedBy}, ${ago})`,
  }
  if (reason === 'claimer-not-found') return {
    title: `${guest.name} still needs a text`,
    body: `${card.claimedBy ? `Claimed by ${card.claimedBy}` : 'Claimed'} ${ago} ago, but not texted yet. Can someone reach out?`,
    summary: `Overdue: ${guest.name} (claimed${card.claimedBy ? ` by ${card.claimedBy}, not a leader in the app` : ', no name'}, ${ago})`,
  }
  const where = guest.crew ? LABEL[guest.crew] : 'Needs a crew'
  return {
    title: `${guest.name} still needs a leader`,
    body: `${where} · waiting ${ago} for someone to claim them. Tap to claim.`,
    summary: `Overdue: ${guest.name} (not claimed, ${ago})`,
  }
}

const realDeps = { listCards, loadLeaders, peopleById, badgeContext, pushTo, firstTime, saveLog, pushReady }

// The daily job. force: run whatever the hour (manual runs and tests).
// → a summary of what happened (returned to the cron call and logged)
export async function runOverdue({ now = new Date(), force = false, deps = {} } = {}) {
  const d = { ...realDeps, ...deps }
  const hour = hourThere(now)
  if (!force && hour !== SEND_HOUR) return { skipped: 'not-send-hour', hour }
  if (!d.pushReady()) return { skipped: 'push-off' }

  const t = now.getTime()
  const day = dayThere(now)
  const due = overdueCards(await d.listCards(), t)
  if (!due.length) return { day, overdue: 0, cards: [] }

  const ids = [...new Set(due.map(c => c.personId).filter(Boolean))]
  const [leaders, people, countFor] = await Promise.all([
    d.loadLeaders(),
    ids.length ? d.peopleById(ids) : {},
    d.badgeContext().catch(() => null),
  ])

  const cards = []
  for (const card of due) {
    // Once per card per day, even if the job runs twice.
    if (!(await d.firstTime(`overdue-${card.cardId}-${day}`, { personId: String(card.personId || '') }))) {
      cards.push({ cardId: card.cardId, skipped: 'already-reminded' }); continue
    }
    const p = people[card.personId] || {}
    const crew = p.list && p.list !== 'unassigned' ? p.list : crewForAge(Number.isInteger(p.age) ? p.age : null)
    const guest = { name: p.name || 'A guest', crew, gender: sexOf(p.gender) }
    const { reason, to, all } = remindersFor(card, guest, leaders)
    const msg = overdueMessage(card, guest, reason, t)
    const forIds = new Set(to.map(l => l.id))
    const log = startLog('overdue', msg.summary, { personId: String(card.personId || ''), cardId: String(card.cardId) })
    const counts = await Promise.all(all.map(l => d.pushTo(l.id, {
      title: msg.title, body: msg.body,
      url: card.personId ? `/people#/person/${card.personId}` : '/people',
      tag: `overdue-${card.cardId}`,
      badgeFor: countFor ? dev => countFor(l.name, dev.crew) : undefined,
      log, logName: l.name, logDetail: forIds.has(l.id) ? 'overdue reminder' : 'admin copy',
    }).catch(err => { console.error('overdue push failed:', l.id, err.message); return 0 })))
    await d.saveLog(log).catch(err => console.error('notification log failed:', err.message))
    cards.push({
      cardId: card.cardId, guest: guest.name, reason, since: card.since,
      to: to.map(l => l.name), admins: all.filter(l => !forIds.has(l.id)).map(l => l.name),
      reached: counts.filter(n => n > 0).length,
    })
  }
  return { day, overdue: due.length, cards }
}
