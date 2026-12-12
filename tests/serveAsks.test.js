// Requests to serve (api/_lib/serveAsks.js and openAsks in services.js):
// who gets a push and when, against stubs. Nothing reaches Planning Center
// or a phone.
// Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { askedNow, runServeAsks, askMessage } from '../api/_lib/serveAsks.js'
import { openAsks } from '../api/_lib/services.js'

const ASK = { memberId: '900', personId: '7', name: 'Hannah Lleras', team: 'Band', position: 'Vocals', planId: '1', startsAt: '2099-12-18T03:00:00Z' }

let pushed, marked, devices
function deps(extra = {}) {
  return {
    pushReady: () => true,
    inQuietHours: () => false,
    devicesFor: async id => devices[id] || [],
    firstTime: async key => (marked.has(key) ? false : (marked.add(key), true)),
    pushTo: async (id, note) => { pushed.push({ id, ...note }); return 1 },
    saveLog: async () => {},
    ...extra,
  }
}
beforeEach(() => { pushed = []; marked = new Set(); devices = { 7: [{ endpoint: 'x' }] } })

test('the message names the team, spot and day, and opens the Team tab', () => {
  const m = askMessage(ASK, 'Connor Takata')
  assert.equal(m.title, "You're asked to serve")
  assert.match(m.body, /^Connor asked you to serve on Band · Vocals, Thu, Dec 17\. Answer in Planning Center\.$/)
  assert.equal(m.url, '/people#/services/1/team')
})

test('asking from the Toolkit pushes once', async () => {
  assert.deepEqual(await askedNow(ASK, 'Connor Takata', deps()), { reached: 1 })
  assert.equal(pushed.length, 1)
  assert.equal(pushed[0].id, '7')
  assert.deepEqual(await askedNow(ASK, 'Connor Takata', deps()), { skipped: 'already-pushed' })
  assert.equal(pushed.length, 1)
})

test('no push for someone without notifications, and nothing marked', async () => {
  devices = {}
  assert.deepEqual(await askedNow(ASK, '', deps()), { skipped: 'no-devices' })
  assert.equal(pushed.length, 0)
  assert.equal(marked.size, 0)
})

test('during quiet hours the push waits for the 9 AM run', async () => {
  assert.deepEqual(await askedNow(ASK, '', deps({ inQuietHours: () => true })), { skipped: 'quiet-hours' })
  assert.equal(marked.size, 0)
  const out = await runServeAsks({ deps: deps({ openAsks: async () => [ASK] }) })
  assert.equal(out.pushed.length, 1)
  assert.match(pushed[0].body, /^You've been asked to serve on Band · Vocals/)
})

test('the daily run skips people without notifications and requests already pushed', async () => {
  const other = { ...ASK, memberId: '901', personId: '8', name: 'Zach Edwards' }
  marked.add('serve-902')
  const done = { ...ASK, memberId: '902' }
  const out = await runServeAsks({ deps: deps({ openAsks: async () => [ASK, other, done] }) })
  assert.equal(out.open, 3)
  assert.deepEqual(out.pushed.map(p => p.memberId), ['900'])
  assert.ok(!marked.has('serve-901'))
})

test('push off: nothing happens', async () => {
  assert.deepEqual(await runServeAsks({ deps: deps({ pushReady: () => false, openAsks: async () => { throw new Error('should not read') } }) }), { skipped: 'push-off' })
})

test('openAsks lists only sent, unanswered requests', async () => {
  globalThis.fetch = async url => {
    url = String(url)
    if (/\/plans\?filter=future/.test(url)) return Response.json({
      data: [{ id: '1', type: 'Plan', attributes: { sort_date: ASK.startsAt }, relationships: { plan_times: { data: [{ type: 'PlanTime', id: 't1' }] } } }],
      included: [{ type: 'PlanTime', id: 't1', attributes: { time_type: 'service', name: 'Service', starts_at: ASK.startsAt, ends_at: null } }],
    })
    if (/\/plans\/1\/team_members/.test(url)) {
      const m = (id, pid, status, extra = {}) => ({ id, attributes: { name: `P${pid}`, status, team_position_name: 'Vocals', ...extra }, relationships: { person: { data: { id: pid } }, team: { data: { id: '50' } } } })
      return Response.json({
        data: [
          m('a', '1', 'U', { prepare_notification: false, notification_sent_at: '2099-12-01T00:00:00Z' }),  // asked
          m('b', '2', 'U', { prepare_notification: true }),                                                // penciled in
          m('c', '3', 'C'), m('d', '4', 'D'),                                                              // answered
          m('e', '5', 'U', { prepare_notification: true, notification_sent_at: '2099-12-02T00:00:00Z' }),  // sent later
        ],
        included: [{ type: 'Team', id: '50', attributes: { name: 'Band', sequence: 1 } }],
      })
    }
    return new Response('not stubbed', { status: 404 })
  }
  const asks = await openAsks()
  assert.deepEqual(asks.map(a => a.memberId), ['a', 'e'])
  assert.equal(asks[0].team, 'Band')
  assert.equal(asks[0].planId, '1')
  assert.equal(asks[0].startsAt, ASK.startsAt)
})

// Answering your own request (answerAsk in services.js)
import { answerAsk } from '../api/_lib/services.js'
function answerStub({ person = '7', status = 'U', actionStatus = 200 } = {}) {
  const calls = []
  globalThis.fetch = async (url, opts = {}) => {
    url = String(url); const method = opts.method || 'GET'
    calls.push({ method, url, body: opts.body ? JSON.parse(opts.body) : null })
    if (method === 'GET' && /\/team_members\/900$/.test(url)) return Response.json({
      data: { id: '900', type: 'PlanPerson', attributes: { status }, relationships: { person: { data: { id: person } } } },
    })
    if (method === 'POST' && /\/people\/7\/schedules\/900\/(accept|decline)$/.test(url)) {
      return actionStatus < 300 ? new Response(null, { status: 204 }) : new Response('nope', { status: actionStatus })
    }
    if (method === 'PATCH' && /\/team_members\/900$/.test(url)) return Response.json({ data: { id: '900' } })
    return new Response('not stubbed', { status: 404 })
  }
  return calls
}

test('accepting your own request answers it as you in Planning Center', async () => {
  const calls = answerStub()
  assert.deepEqual(await answerAsk('1', '900', '7', 'accept'), { memberId: '900', status: 'confirmed', via: 'schedule' })
  const post = calls.find(c => c.method === 'POST')
  assert.match(post.url, /\/people\/7\/schedules\/900\/accept$/)
  assert.equal(post.body, null)
})

test('declining sends the reason', async () => {
  const calls = answerStub()
  await answerAsk('1', '900', '7', 'decline', '  Out of town  ')
  const post = calls.find(c => c.method === 'POST')
  assert.match(post.url, /\/decline$/)
  assert.equal(post.body.data.attributes.reason, 'Out of town')
})

test('if Planning Center refuses the answer from the Toolkit, it sets the status on the plan', async () => {
  const calls = answerStub({ actionStatus: 403 })
  assert.equal((await answerAsk('1', '900', '7', 'decline', 'Sick')).via, 'status')
  const patch = calls.find(c => c.method === 'PATCH')
  assert.deepEqual(patch.body.data.attributes, { status: 'D', decline_reason: 'Sick' })
})

test("you can't answer someone else's request, or one already answered", async () => {
  answerStub({ person: '8' })
  await assert.rejects(answerAsk('1', '900', '7', 'accept'), /not yours/)
  const calls = answerStub({ status: 'C' })
  await assert.rejects(answerAsk('1', '900', '7', 'accept'), /changed/)
  assert.equal(calls.filter(c => c.method !== 'GET').length, 0)
  await assert.rejects(answerAsk('1', '900', '7', 'maybe'), /bad answer/)
})
