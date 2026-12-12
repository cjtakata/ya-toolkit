// Home's "Needs you" block: everything that's waiting on the signed-in leader
// right now, in one list. What's on it, for whom, and when each item clears is
// written up in docs/needs-you.md; keep the two in step.
//
// Its row count is the same number as the app-icon badge: the guest cards here
// are exactly the ones badgeCount() counts, each unread entry (a mention, or
// one guest's new crew notes) is one row and one badge, and so is each request
// to serve waiting on your answer.
import { inCrew } from './badgeCount.js'
import { isOverdue, overdueSince } from './overdue.js'

// Order on Home: most urgent first. svc-mention: someone @mentioned you (or
// your team) in a service's comments, or replied to your comment there.
// svc-comment: new comments on a service you're on (one row per service).
export const KIND_ORDER = ['overdue', 'mention', 'svc-mention', 'serve', 'claimed', 'new', 'comment', 'svc-comment']
const SERVICE_KINDS = new Set(['svc-mention', 'svc-comment'])

const asc  = key => (a, b) => (a[key] || '').localeCompare(b[key] || '')
const desc = key => (a, b) => (b[key] || '').localeCompare(a[key] || '')

// cards:  open follow-up cards from /api/cards (with .person)
// unread: /api/notes?mentions=1 entries ({ kind: 'mention' | 'comment' | 'svc-mention' | 'svc-comment', ... })
// asks:   requests to serve waiting on my answer ({ memberId, planId, team, position, startsAt })
// me:     the leader's full name (as written on claims); crew: Home's crew picker
// now:    ms
// → [{ key, kind, personId, guest, at, ...extra }] in display order
export function needsYou({ cards = [], unread = [], asks = [], me, crew = 'all', now = Date.now() }) {
  const groups = Object.fromEntries(KIND_ORDER.map(k => [k, []]))

  for (const c of cards) {
    const mine = c.state === 'claimed' && !!me && c.claimedBy === me
    const open = (c.state === 'waiting' && inCrew(c, crew)) || mine
    if (!open || !c.personId) continue
    const base = { personId: String(c.personId), guest: c.person?.name || 'A guest', cardId: c.cardId,
      crew: c.person?.list || 'unassigned' }
    if (isOverdue(c, now)) {
      groups.overdue.push({ ...base, key: `overdue-${c.cardId}`, kind: 'overdue', mine, at: overdueSince(c) })
    } else if (mine) {
      groups.claimed.push({ ...base, key: `claimed-${c.cardId}`, kind: 'claimed', at: c.claimedAt })
    } else {
      groups.new.push({ ...base, key: `new-${c.cardId}`, kind: 'new', at: c.movedToStepAt || c.submittedAt })
    }
  }

  for (const u of unread) {
    if (SERVICE_KINDS.has(u.kind)) {
      groups[u.kind].push({ ...u, key: `${u.kind}-${u.noteId}`, planId: String(u.planId) })
      continue
    }
    const kind = u.kind === 'comment' ? 'comment' : 'mention'
    groups[kind].push({ ...u, key: `${kind}-${u.noteId}`, kind, personId: String(u.personId) })
  }

  for (const a of asks) {
    groups.serve.push({ ...a, key: `serve-${a.memberId}`, kind: 'serve', planId: String(a.planId), at: a.startsAt })
  }

  groups.overdue.sort(asc('at'))     // waiting longest first
  groups.mention.sort(desc('at'))    // newest first
  groups.serve.sort(asc('at'))       // soonest service first
  groups.claimed.sort(asc('at'))
  groups.new.sort(asc('at'))
  groups.comment.sort(desc('at'))
  groups['svc-mention'].sort(desc('at'))
  groups['svc-comment'].sort(desc('at'))
  return KIND_ORDER.flatMap(k => groups[k])
}
