// Home's "Needs you" block (src/components/needsYou.js), unread crew notes
// (api/_lib/push.js) and who gets them (api/_lib/mentions.js).
// Run: npm install, then npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { needsYou } from '../src/components/needsYou.js'
import { badgeCount } from '../src/components/badgeCount.js'
import { crewNoteRecipients } from '../api/_lib/mentions.js'
import { __setStore, addUnreadMention, addUnreadComment, unreadMentions, markMentionsRead, COMMENT_DAYS } from '../api/_lib/push.js'

// Times are UTC; Pacific is UTC-8 in December.
const NOW = Date.parse('2026-12-05T17:00:00Z')        // Sat Dec 5, 9 AM Pacific
const hoursAgo = h => new Date(NOW - h * 3_600_000).toISOString()
const ME = 'Natalie LaMarche'

const card = (id, extra = {}) => ({
  cardId: String(id), personId: String(100 + id), state: 'waiting', stage: 'ready',
  claimedBy: null, claimedAt: null, movedToStepAt: hoursAgo(2), submittedAt: hoursAgo(2),
  person: { name: `Guest ${id}`, list: 'college' }, ...extra,
})
const kinds = items => items.map(i => i.kind)

test('every kind of row, in order: overdue, mentions, yours to text, new cards, crew notes', () => {
  const cards = [
    card(1),                                                                              // new
    card(2, { state: 'claimed', claimedBy: ME, claimedAt: hoursAgo(3) }),                 // yours to text
    card(3, { state: 'claimed', claimedBy: ME, claimedAt: hoursAgo(30) }),                // overdue, mine
    card(4, { movedToStepAt: hoursAgo(50), submittedAt: hoursAgo(50) }),                  // overdue, unclaimed
  ]
  const unread = [
    { noteId: 'n1', personId: '900', guest: 'Jayna', author: 'Ana Ruiz', quote: 'hi', at: hoursAgo(1) },
    { kind: 'comment', noteId: 'n2', personId: '901', guest: 'Levi', author: 'Sam Lee', quote: 'met him', at: hoursAgo(5), count: 2 },
  ]
  const items = needsYou({ cards, unread, me: ME, crew: 'college', now: NOW })
  assert.deepEqual(kinds(items), ['overdue', 'overdue', 'mention', 'claimed', 'new', 'comment'])
  assert.deepEqual(items.slice(0, 2).map(i => i.cardId), ['4', '3'])   // waiting longest first
  assert.equal(items[0].mine, false)
  assert.equal(items[1].mine, true)
})

test('a claimed card counts from the claim: claimed Thursday night is not overdue Friday 9 AM', () => {
  const fri9 = Date.parse('2026-12-04T17:00:00Z')
  const c = card(5, { state: 'claimed', claimedBy: ME, claimedAt: '2026-12-04T04:24:00Z', movedToStepAt: '2026-12-04T04:24:00Z' })
  assert.deepEqual(kinds(needsYou({ cards: [c], me: ME, now: fri9 })), ['claimed'])
  assert.deepEqual(kinds(needsYou({ cards: [c], me: ME, now: NOW })), ['overdue'])
})

test("not listed: other leaders' claims, texted cards, other crews' new cards", () => {
  const cards = [
    card(6, { state: 'claimed', claimedBy: 'Vinny Diaz', claimedAt: hoursAgo(40) }),
    card(7, { state: 'contacted', claimedBy: ME, claimedAt: hoursAgo(40) }),
    card(8, { person: { name: 'X', list: 'youngpro' } }),
    card(9, { person: { name: 'Y', list: 'unassigned' } }),   // no crew yet: everyone sees it
  ]
  const items = needsYou({ cards, me: ME, crew: 'college', now: NOW })
  assert.deepEqual(items.map(i => i.cardId), ['9'])
  assert.equal(needsYou({ cards, me: ME, crew: 'all', now: NOW }).length, 2)   // 8 and 9
})

test('snoozed cards are not overdue', () => {
  const c = card(10, { stage: 'snoozed', movedToStepAt: hoursAgo(80) })
  assert.deepEqual(kinds(needsYou({ cards: [c], crew: 'college', now: NOW })), ['new'])
})

test('row count matches the app-icon badge', () => {
  const cards = [
    card(1), card(2, { state: 'claimed', claimedBy: ME, claimedAt: hoursAgo(30) }),
    card(3, { person: { name: 'X', list: 'youngpro' } }),
    card(4, { state: 'claimed', claimedBy: 'Vinny Diaz', claimedAt: hoursAgo(3) }),
    card(5, { state: 'contacted' }),
  ]
  const unread = [{ noteId: 'a', personId: '1' }, { kind: 'comment', noteId: 'b', personId: '2' }]
  for (const crew of ['college', 'youngpro', 'all']) {
    assert.equal(needsYou({ cards, unread, me: ME, crew, now: NOW }).length,
      badgeCount(cards, { crew, me: ME }) + unread.length, crew)
  }
})

// ── Who a crew note reaches ─────────────────────────────────────────────
const ADMIN = '83780614'
const leaders = [
  { id: ADMIN, name: 'Connor Takata', crew: 'youngpro' },
  { id: '1', name: 'Natalie LaMarche', crew: 'college' },
  { id: '2', name: 'Vinny Diaz', crew: 'college' },
  { id: '4', name: 'Ana Ruiz', crew: 'earlycareer' },
]

test("a note reaches the guest's crew and the admins, never the author", () => {
  assert.deepEqual(crewNoteRecipients(leaders, { crew: 'college', authorId: '2', admins: [ADMIN] }).sort(), ['1', ADMIN].sort())
  assert.deepEqual(crewNoteRecipients(leaders, { crew: 'college', authorId: ADMIN, admins: [ADMIN] }).sort(), ['1', '2'])
})

test('leaders the note @mentioned are left out (they have the mention)', () => {
  assert.deepEqual(crewNoteRecipients(leaders, { crew: 'college', authorId: '4', mentioned: ['1'], admins: [ADMIN] }).sort(), ['2', ADMIN].sort())
})

test('a guest with no crew reaches only the admins', () => {
  assert.deepEqual(crewNoteRecipients(leaders, { crew: null, authorId: '1', admins: [ADMIN] }), [ADMIN])
})

// ── Unread crew notes in the store ──────────────────────────────────────
function memoryStore() {
  const m = new Map()
  return { async read(p) { return m.has(p) ? JSON.parse(m.get(p)) : null }, async write(p, o) { m.set(p, JSON.stringify(o)) } }
}

test('notes on one guest fold into one entry with a count; opening the guest clears it', async () => {
  __setStore(memoryStore())
  await addUnreadComment(['1'], { noteId: 'a', personId: '50', guest: 'Katelyn', author: 'Vinny Diaz', quote: 'first' }, NOW)
  await addUnreadComment(['1'], { noteId: 'b', personId: '50', guest: 'Katelyn', author: 'Sam Lee', quote: 'second' }, NOW)
  await addUnreadComment(['1'], { noteId: 'c', personId: '51', guest: 'Levi', author: 'Sam Lee', quote: 'x' }, NOW)
  let list = await unreadMentions('1', NOW)
  assert.equal(list.length, 2)
  const k = list.find(e => e.personId === '50')
  assert.equal(k.count, 2)
  assert.equal(k.quote, 'second')
  assert.equal(k.kind, 'comment')
  list = await markMentionsRead('1', '50', NOW)
  assert.deepEqual(list.map(e => e.personId), ['51'])
})

test('a note that already reached a leader as a mention is not added again', async () => {
  __setStore(memoryStore())
  await addUnreadMention(['1'], { noteId: 'm', personId: '50', guest: 'Katelyn', author: 'Vinny', quote: 'hey' })
  await addUnreadComment(['1'], { noteId: 'm', personId: '50', guest: 'Katelyn', author: 'Vinny', quote: 'hey' }, NOW)
  const list = await unreadMentions('1', NOW)
  assert.equal(list.length, 1)
  assert.equal(list[0].kind, undefined)
})

test(`crew notes drop off after ${COMMENT_DAYS} days; mentions don't`, async () => {
  __setStore(memoryStore())
  const old = new Date(NOW - (COMMENT_DAYS + 1) * 86_400_000).toISOString()
  await addUnreadComment(['1'], { noteId: 'a', personId: '50', guest: 'K', author: 'V', quote: 'q', at: old }, NOW)
  await addUnreadMention(['1'], { noteId: 'm', personId: '51', guest: 'L', author: 'V', quote: 'q', at: old })
  const list = await unreadMentions('1', NOW)
  assert.deepEqual(list.map(e => e.noteId), ['m'])
  __setStore(null)
})

test('requests to serve are rows in Needs you, soonest service first, after mentions', () => {
  const asks = [
    { memberId: 'm2', planId: '9', team: 'Band', position: 'Vocals', startsAt: '2099-01-14T03:00:00Z' },
    { memberId: 'm1', planId: '8', team: 'Service', position: 'Speaker', startsAt: '2099-01-07T03:00:00Z' },
  ]
  const unread = [{ kind: 'mention', noteId: 'n1', personId: '5', at: '2099-01-01T00:00:00Z' }]
  const rows = needsYou({ cards: [], unread, asks, me: 'Connor Takata' })
  assert.deepEqual(rows.map(r => r.key), ['mention-n1', 'serve-m1', 'serve-m2'])
  assert.equal(rows[1].planId, '8')
  assert.equal(rows[1].kind, 'serve')
})
