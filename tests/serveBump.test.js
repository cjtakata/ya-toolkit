// Bumping a request to serve (bumpStatus / bumpNow in api/_lib/serveAsks.js,
// bumpTarget in services.js), against stubs. Nothing reaches Planning Center
// or a phone.
// Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { bumpStatus, bumpNow, bumpMessage, BUMP_GAP_MS } from '../api/_lib/serveAsks.js'
import { bumpTarget } from '../api/_lib/services.js'

const ASK = { memberId: '900', personId: '7', name: 'Hannah Lleras', team: 'Band', position: 'Vocals', planId: '1', startsAt: '2099-12-18T03:00:00Z' }
const NOW = Date.parse('2099-12-10T18:00:00Z')

let pushed, kv, devices
function deps(extra = {}) {
  return {
    pushReady: () => true,
    inQuietHours: () => false,
    devicesFor: async id => devices[id] || [],
    pushTo: async (id, note) => { pushed.push({ id, ...note }); return 1 },
    saveLog: async () => {},
    kvRead: async path => kv[path] || null,
    kvWrite: async (path, obj) => { kv[path] = obj },
    now: () => NOW,
    ...extra,
  }
}
beforeEach(() => { pushed = []; kv = {}; devices = { 7: [{ endpoint: 'x' }] } })

test('the bump names the spot and day, and opens the Team tab', () => {
  const m = bumpMessage(ASK, 'Connor Takata')
  assert.equal(m.title, 'Can you serve?')
  assert.equal(m.body, "Connor is checking in: you're asked to serve on Band · Vocals, Thu, Dec 17. Tap to answer.")
  assert.equal(m.url, '/people#/services/1/team')
})

test('a bump pushes once, then waits 12 hours', async () => {
  assert.equal((await bumpStatus(ASK, deps())).can, true)
  const out = await bumpNow(ASK, 'Connor Takata', deps())
  assert.equal(out.reached, 1)
  assert.equal(pushed.length, 1)
  assert.equal(pushed[0].id, '7')
  assert.equal(pushed[0].title, 'Can you serve?')
  const st = await bumpStatus(ASK, deps())
  assert.equal(st.can, false)
  assert.equal(st.why, 'too-soon')
  assert.equal(st.by, 'Connor Takata')
  await assert.rejects(bumpNow(ASK, 'Connor Takata', deps()), /too-soon/)
  assert.equal(pushed.length, 1)
  // 12 hours later it can go again
  assert.equal((await bumpStatus(ASK, deps({ now: () => NOW + BUMP_GAP_MS + 1 }))).can, true)
})

test('no bump without notifications on, or in quiet hours', async () => {
  devices = {}
  assert.equal((await bumpStatus(ASK, deps())).why, 'no-devices')
  devices = { 7: [{ endpoint: 'x' }] }
  assert.equal((await bumpStatus(ASK, deps({ inQuietHours: () => true }))).why, 'quiet-hours')
  await assert.rejects(bumpNow(ASK, '', deps({ inQuietHours: () => true })), /quiet-hours/)
  assert.equal((await bumpStatus(ASK, deps({ pushReady: () => false }))).why, 'push-off')
  assert.equal(pushed.length, 0)
})

function memberStub(attrs, { startsAt = ASK.startsAt } = {}) {
  globalThis.fetch = async url => {
    url = String(url)
    if (/\/team_members\/900\?include=team$/.test(url)) return Response.json({
      data: { id: '900', type: 'PlanPerson', attributes: { name: 'Hannah Lleras', team_position_name: 'Vocals', ...attrs }, relationships: { person: { data: { id: '7' } } } },
      included: [{ type: 'Team', id: '50', attributes: { name: 'Band' } }],
    })
    if (/\/plans\/1\?include=plan_times$/.test(url)) return Response.json({
      data: { id: '1', type: 'Plan', attributes: { sort_date: startsAt }, relationships: { plan_times: { data: [{ type: 'PlanTime', id: 't1' }] } } },
      included: [{ type: 'PlanTime', id: 't1', attributes: { time_type: 'service', name: 'Service', starts_at: startsAt, ends_at: null } }],
    })
    return new Response('not stubbed', { status: 404 })
  }
}

test('only a sent request that is still waiting can be bumped', async () => {
  memberStub({ status: 'U', prepare_notification: false, notification_sent_at: '2099-12-01T00:00:00Z' })
  assert.deepEqual(await bumpTarget('1', '900'), { ...ASK, memberId: '900', personId: '7' })
  memberStub({ status: 'C' })
  await assert.rejects(bumpTarget('1', '900'), /changed/)
  memberStub({ status: 'U', prepare_notification: true })
  await assert.rejects(bumpTarget('1', '900'), /not sent/)
  memberStub({ status: 'U' }, { startsAt: '2000-01-01T03:00:00Z' })
  await assert.rejects(bumpTarget('1', '900'), /past/)
  await assert.rejects(bumpTarget('1', 'x'), /bad member/)
})
