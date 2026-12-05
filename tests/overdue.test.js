// Daily overdue reminders (api/_lib/overdue.js) and the cron check (api/push.js).
// Run: npm install, then npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  overdueCards, remindersFor, overdueMessage, runOverdue, hourThere, dayThere,
} from '../api/_lib/overdue.js'
import { isCronRequest } from '../api/push.js'

// Times are UTC; Pacific is UTC-8 in December.
const THU_NIGHT = '2026-12-04T04:24:00Z'   // Thu Dec 3, 8:24 PM Pacific
const FRI_9AM   = Date.parse('2026-12-04T17:00:00Z')
const SAT_9AM   = Date.parse('2026-12-05T17:00:00Z')

const ADMIN = '83780614'
const leaders = [
  { id: ADMIN, name: 'Connor Takata', crew: 'youngpro', gender: 'Male' },
  { id: '1', name: 'Natalie LaMarche', crew: 'college', gender: null },
  { id: '2', name: 'Vinny Diaz', crew: 'college', gender: 'Female' },
  { id: '3', name: 'Sam Lee', crew: 'college', gender: 'Male' },
  { id: '4', name: 'Ana Ruiz', crew: 'earlycareer', gender: 'Female' },
]
const ids = list => list.map(l => l.id).sort()

const claimed = (extra = {}) => ({
  cardId: '57442202', personId: '179386474', state: 'claimed', stage: 'ready',
  claimedBy: 'Natalie LaMarche', claimedAt: THU_NIGHT, movedToStepAt: THU_NIGHT, ...extra,
})
const waiting = (extra = {}) => ({
  cardId: '100', personId: '200', state: 'waiting', stage: 'ready',
  claimedBy: null, claimedAt: null, movedToStepAt: THU_NIGHT, submittedAt: THU_NIGHT, ...extra,
})

test('claimed Thursday night: not overdue Friday 9 AM, overdue Saturday 9 AM', () => {
  assert.equal(overdueCards([claimed()], FRI_9AM).length, 0)
  assert.equal(overdueCards([claimed()], SAT_9AM).length, 1)
})

test('a waiting card counts from when it reached the step', () => {
  assert.equal(overdueCards([waiting()], FRI_9AM).length, 0)
  assert.equal(overdueCards([waiting()], SAT_9AM).length, 1)
})

test('a reassigned card counts from the latest claim', () => {
  const card = claimed({ claimedAt: '2026-12-05T02:00:00Z', movedToStepAt: THU_NIGHT })   // Fri 6 PM Pacific
  assert.equal(overdueCards([card], SAT_9AM).length, 0)
})

test('texted, removed and snoozed cards are never overdue', () => {
  const old = '2026-11-01T00:00:00Z'
  const cards = [
    claimed({ state: 'contacted', claimedAt: old }),
    claimed({ state: 'removed', claimedAt: old }),
    claimed({ stage: 'snoozed', claimedAt: old }),
  ]
  assert.equal(overdueCards(cards, SAT_9AM).length, 0)
})

test('claimed: only the leader who claimed it, plus an admin copy', () => {
  const r = remindersFor(claimed(), { name: 'Katelyn Sanchez', crew: 'college', gender: 'F' }, leaders, [ADMIN])
  assert.equal(r.reason, 'claimed')
  assert.deepEqual(ids(r.to), ['1'])
  assert.deepEqual(ids(r.all), ['1', ADMIN].sort())
})

test('claim names match ignoring case and extra spaces', () => {
  const r = remindersFor(claimed({ claimedBy: ' natalie  lamarche ' }), { name: 'K', crew: 'college', gender: 'F' }, leaders, [ADMIN])
  assert.deepEqual(ids(r.to), ['1'])
})

test("not claimed: the crew's leaders of the guest's gender, like a new guest", () => {
  const r = remindersFor(waiting(), { name: 'Jo Park', crew: 'college', gender: 'F' }, leaders, [ADMIN])
  assert.equal(r.reason, 'unclaimed')
  assert.deepEqual(ids(r.to), ['2'])
  assert.deepEqual(ids(r.all), ['2', ADMIN].sort())
})

test('not claimed, gender blank: every leader of the crew', () => {
  const r = remindersFor(waiting(), { name: 'Jo Park', crew: 'college', gender: null }, leaders, [ADMIN])
  assert.deepEqual(ids(r.to), ['1', '2', '3'])
})

test('not claimed, no crew: the admins', () => {
  const r = remindersFor(waiting(), { name: 'Jo Park', crew: null, gender: 'F' }, leaders, [ADMIN])
  assert.deepEqual(ids(r.to), [ADMIN])
  assert.deepEqual(ids(r.all), [ADMIN])
})

test("claimed by someone who isn't a leader in the app: falls back to the crew", () => {
  const r = remindersFor(claimed({ claimedBy: 'Someone Else' }), { name: 'K', crew: 'earlycareer', gender: 'F' }, leaders, [ADMIN])
  assert.equal(r.reason, 'claimer-not-found')
  assert.deepEqual(ids(r.to), ['4'])
})

test('messages name the guest and how long', () => {
  const [card] = overdueCards([claimed()], SAT_9AM)
  const m = overdueMessage(card, { name: 'Katelyn Sanchez', crew: 'college' }, 'claimed', SAT_9AM)
  assert.equal(m.title, 'Follow up with Katelyn Sanchez')
  assert.match(m.body, /^You claimed Katelyn over a day ago/)
  const [w] = overdueCards([waiting({ movedToStepAt: '2026-12-02T04:00:00Z' })], SAT_9AM)
  const u = overdueMessage(w, { name: 'Jo Park', crew: 'college' }, 'unclaimed', SAT_9AM)
  assert.equal(u.title, 'Jo Park still needs a leader')
  assert.match(u.body, /^College Life · waiting 3 days/)
})

test('9 AM Pacific in winter and summer time', () => {
  assert.equal(hourThere(new Date('2026-12-05T17:30:00Z')), 9)   // PST: the 17:00 UTC run
  assert.equal(hourThere(new Date('2026-12-05T16:30:00Z')), 8)
  assert.equal(hourThere(new Date('2026-07-01T16:30:00Z')), 9)   // PDT: the 16:00 UTC run
  assert.equal(hourThere(new Date('2026-07-01T17:30:00Z')), 10)
  assert.equal(dayThere(new Date('2026-12-05T17:30:00Z')), '2026-12-05')
})

// ── The whole job, with Planning Center and push faked ─────────────────────
function fakes(cards) {
  const once = new Set(), pushes = [], logs = []
  return {
    pushes, logs,
    deps: {
      pushReady: () => true,
      listCards: async () => cards,
      loadLeaders: async () => leaders,
      peopleById: async () => ({
        179386474: { name: 'Katelyn Sanchez', list: 'college', gender: 'Female', age: 20 },
        200: { name: 'Jo Park', list: 'unassigned', gender: 'Male', age: 24 },   // no crew: from age → Early Career
      }),
      badgeContext: async () => () => 1,
      firstTime: async key => (once.has(key) ? false : (once.add(key), true)),
      pushTo: async (id, note) => { pushes.push({ id, ...note }); return 1 },
      saveLog: async log => { logs.push(log) },
    },
  }
}

test('runs only at 9 AM Pacific unless forced', async () => {
  const f = fakes([claimed()])
  assert.deepEqual(await runOverdue({ now: new Date('2026-12-05T16:10:00Z'), deps: f.deps }), { skipped: 'not-send-hour', hour: 8 })
  assert.equal(f.pushes.length, 0)
  const forced = await runOverdue({ now: new Date('2026-12-05T16:10:00Z'), force: true, deps: f.deps })
  assert.equal(forced.overdue, 1)
})

test('Saturday 9 AM: Natalie gets Katelyn, an unclaimed guest goes to their crew, admin copies, once a day', async () => {
  const f = fakes([claimed(), waiting(), claimed({ cardId: '9', personId: '9', claimedAt: '2026-12-05T10:00:00Z' })])
  const now = new Date(SAT_9AM + 5 * 60_000)
  const r = await runOverdue({ now, deps: f.deps })
  assert.equal(r.overdue, 2)

  const katelyn = f.pushes.filter(p => p.tag === 'overdue-57442202')
  assert.deepEqual(katelyn.map(p => p.id).sort(), ['1', ADMIN].sort())
  assert.equal(katelyn.find(p => p.id === '1').logDetail, 'overdue reminder')
  assert.equal(katelyn.find(p => p.id === ADMIN).logDetail, 'admin copy')
  assert.equal(katelyn[0].title, 'Follow up with Katelyn Sanchez')
  assert.equal(katelyn[0].url, '/people#/person/179386474')

  const jo = f.pushes.filter(p => p.tag === 'overdue-100')
  assert.deepEqual(jo.map(p => p.id).sort(), [ADMIN, '4'].sort())   // Early Career has no male leader → all of it
  assert.equal(f.logs.length, 2)
  assert.equal(f.logs[0].kind, 'overdue')

  // A second run the same day sends nothing more.
  const again = await runOverdue({ now, deps: f.deps })
  assert.equal(f.pushes.length, 4)
  assert.ok(again.cards.every(c => c.skipped === 'already-reminded'))

  // The next morning it reminds again, and the card claimed early Saturday
  // (under 24 hours at Saturday 9 AM) is now overdue too.
  const sun = await runOverdue({ now: new Date(SAT_9AM + 86_400_000), deps: f.deps })
  assert.equal(sun.overdue, 3)
  assert.equal(f.pushes.length, 10)
})

test('nothing overdue: no pushes, no log', async () => {
  const f = fakes([claimed()])
  const r = await runOverdue({ now: new Date(FRI_9AM), deps: f.deps })
  assert.equal(r.overdue, 0)
  assert.equal(f.pushes.length + f.logs.length, 0)
})

test('only a request with the cron secret counts as the cron', () => {
  const req = auth => ({ headers: auth === undefined ? {} : { authorization: auth } })
  assert.equal(isCronRequest(req('Bearer s3cret'), 's3cret'), true)
  assert.equal(isCronRequest(req('Bearer wrong!'), 's3cret'), false)
  assert.equal(isCronRequest(req(), 's3cret'), false)
  assert.equal(isCronRequest(req('Bearer '), ''), false)          // no secret set: never
  assert.equal(isCronRequest(req('Bearer undefined'), undefined), false)
})
