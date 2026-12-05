// When a follow-up card is overdue: open (waiting for a claim, or claimed but
// not texted), not snoozed, and 24 hours or more in its step. Shared by the
// 9 AM reminder push (api/_lib/overdue.js) and Home's "Needs you" block
// (needsYou.js), so both always agree on what counts as overdue.
//
// The clock: a claimed card counts from its latest claim (a reassignment starts
// it again); a card waiting for a claim counts from when it reached that step.
// Planning Center's own "overdue" flag isn't used: it stayed false on cards
// well past their due day.
export const OVERDUE_HOURS = 24
const HOUR = 3_600_000, DAY = 24 * HOUR

// When this card's clock started (ISO time), or null.
export function overdueSince(card) {
  if (card.state === 'claimed') return card.claimedAt || card.movedToStepAt || null
  if (card.state === 'waiting') return card.movedToStepAt || card.submittedAt || null
  return null
}

export function isOverdue(card, now) {
  if ((card.state !== 'waiting' && card.state !== 'claimed') || card.stage === 'snoozed') return false
  const since = overdueSince(card)
  return !!since && now - Date.parse(since) >= OVERDUE_HOURS * HOUR
}

// Open, not snoozed, and at least OVERDUE_HOURS in its step at `now` (ms).
export function overdueCards(cards, now) {
  return cards.filter(c => isOverdue(c, now)).map(c => ({ ...c, since: overdueSince(c) }))
}

// "over a day" / "3 days"
export function howLong(since, now) {
  const days = Math.max(1, Math.floor((now - Date.parse(since)) / DAY))
  return days === 1 ? 'over a day' : `${days} days`
}
