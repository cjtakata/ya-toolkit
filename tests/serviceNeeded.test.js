// Opening, changing and removing open spots (api/_lib/services.js):
// teamPositions, openSpots and setSpotCount, against a stubbed fetch.
// Nothing reaches Planning Center.
// Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { teamPositions, openSpots, setSpotCount } from '../api/_lib/services.js'

let calls, routes
beforeEach(() => {
  calls = []
  routes = []
  globalThis.fetch = async (url, opts = {}) => {
    const method = opts.method || 'GET'
    calls.push({ method, url: String(url), body: opts.body ? JSON.parse(opts.body) : null })
    const hit = routes.find(r => r.method === method && r.match.test(String(url)))
    if (!hit) return new Response('not stubbed', { status: 404 })
    if (hit.status === 204) return new Response(null, { status: 204 })
    const body = typeof hit.body === 'function' ? hit.body(String(url)) : hit.body
    return new Response(JSON.stringify(body), { status: hit.status || 200 })
  }
})
const on = (method, match, body, status) => routes.push({ method, match, body, status })
const writes = () => calls.filter(c => c.method !== 'GET')

const AHEAD = '2099-12-18T02:00:00Z', GONE = '2001-12-18T02:00:00Z'
const pos = (id, name, sequence) => ({ type: 'TeamPosition', id, attributes: { name, sequence } })
const team = (id, name, ids, extra = {}) => ({ type: 'Team', id, attributes: { name, schedule_to: 'plan', ...extra }, relationships: { team_positions: { data: ids.map(i => ({ type: 'TeamPosition', id: i })) } } })

// Lobby (60): Greeter, Check-In. Band (50): Vocals, Keys. Old (70) archived.
// Split (80) schedules by time. Empty (90) has no positions.
function setup({ startsAt = AHEAD, needed = [] } = {}) {
  on('GET', /\/teams\?include=team_positions/, {
    data: [
      team('60', 'Lobby ', ['p3', 'p4']), team('50', 'Band', ['p1', 'p2']),
      team('70', 'Old', ['p5'], { archived_at: '2020-01-01T00:00:00Z' }),
      team('80', 'Split', ['p6'], { schedule_to: 'time' }), team('90', 'Empty', []),
    ],
    included: [pos('p1', 'Vocals', 2), pos('p2', 'Keys', 1), pos('p3', 'Greeter', null), pos('p4', 'Check-In', 1), pos('p5', 'Usher', 1), pos('p6', 'Camera', 1)],
  })
  on('GET', /\/plans\/1\?include=plan_times$/, {
    data: { id: '1', type: 'Plan', attributes: { sort_date: startsAt }, relationships: { plan_times: { data: [{ type: 'PlanTime', id: 't1' }] } } },
    included: [{ type: 'PlanTime', id: 't1', attributes: { time_type: 'service', name: 'Service', starts_at: startsAt, ends_at: null } }],
  })
  on('GET', /\/plans\/1\/needed_positions/, {
    data: needed.map(([id, teamId, name, quantity]) => ({ id, attributes: { team_position_name: name, quantity }, relationships: { team: { data: { type: 'Team', id: teamId } } } })),
    included: [{ type: 'Team', id: '60', attributes: { name: 'Lobby' } }, { type: 'Team', id: '50', attributes: { name: 'Band' } }],
  })
}

test('lists live teams with their positions in Planning Center order', async () => {
  setup()
  const teams = await teamPositions(true)
  assert.deepEqual(teams, [
    { id: '60', name: 'Lobby', split: false, positions: [{ id: 'p4', name: 'Check-In' }, { id: 'p3', name: 'Greeter' }] },
    { id: '50', name: 'Band', split: false, positions: [{ id: 'p2', name: 'Keys' }, { id: 'p1', name: 'Vocals' }] },
    { id: '80', name: 'Split', split: true, positions: [{ id: 'p6', name: 'Camera' }] },
  ])
})

test('opens a position the plan does not have yet: one create with the team and position', async () => {
  setup()
  on('POST', /\/plans\/1\/needed_positions$/, { data: { id: '555', type: 'NeededPosition', attributes: { quantity: 2 } } })
  const r = await openSpots('1', { teamId: '60', positionId: 'p3', quantity: 2 })
  assert.deepEqual(r, { teamId: '60', team: 'Lobby', position: 'Greeter', neededId: '555', quantity: 2, before: 0, added: 2 })
  assert.equal(writes().length, 1)
  const body = writes()[0].body.data
  assert.equal(body.type, 'NeededPosition')
  assert.deepEqual(body.attributes, { quantity: 2 })
  assert.deepEqual(body.relationships.team.data, { type: 'Team', id: '60' })
  assert.deepEqual(body.relationships.team_position.data, { type: 'TeamPosition', id: 'p3' })
})

test('if Planning Center refuses the relationships form, tries the ids as attributes', async () => {
  setup()
  let n = 0
  const stubbed = globalThis.fetch
  globalThis.fetch = async (url, opts = {}) => {
    if ((opts.method || 'GET') === 'POST' && /needed_positions$/.test(String(url))) {
      calls.push({ method: 'POST', url: String(url), body: JSON.parse(opts.body) })
      return n++ === 0
        ? new Response('{"errors":[{"detail":"team_id is required"}]}', { status: 422 })
        : new Response(JSON.stringify({ data: { id: '556', attributes: { quantity: 1 } } }), { status: 201 })
    }
    return stubbed(url, opts)
  }
  const r = await openSpots('1', { teamId: '50', position: 'vocals' })
  assert.equal(r.neededId, '556')
  assert.equal(r.position, 'Vocals')
  assert.equal(writes().length, 2)
  const second = writes()[1].body.data
  assert.equal(second.relationships, undefined)
  assert.equal(second.attributes.quantity, 1)
  assert.equal(second.attributes.team_id, 50)
  assert.ok('team_position_id' in second.attributes)
})

test('opening more of a position already open raises its count', async () => {
  setup({ needed: [['900', '60', 'Check-In', 2]] })
  on('PATCH', /\/plans\/1\/needed_positions\/900$/, { data: { id: '900' } })
  const r = await openSpots('1', { teamId: '60', positionId: 'p4', quantity: 1 })
  assert.deepEqual(r, { teamId: '60', team: 'Lobby', position: 'Check-In', neededId: '900', quantity: 3, before: 2, added: 1 })
  assert.equal(writes().length, 1)
  assert.deepEqual(writes()[0].body.data.attributes, { quantity: 3 })
})

test('won\'t open spots on a past service, a split team, an unknown position or a bad count', async () => {
  for (const [opts, spot, msg] of [
    [{ startsAt: GONE }, { teamId: '60', positionId: 'p3' }, /past/],
    [{}, { teamId: '80', positionId: 'p6' }, /split/],
    [{}, { teamId: '60', positionId: 'p1' }, /bad spot/],
    [{}, { teamId: '70', positionId: 'p5' }, /bad spot/],
    [{}, { teamId: '60', positionId: 'p3', quantity: 0 }, /bad count/],
    [{}, { teamId: '60', positionId: 'p3', quantity: 21 }, /bad count/],
  ]) {
    routes = []; calls = []
    setup(opts)
    await assert.rejects(openSpots('1', spot), msg)
    assert.equal(writes().length, 0)
  }
})

test('changes how many are open, when the count is still what the app showed', async () => {
  setup({ needed: [['900', '60', 'Check-In', 2]] })
  on('PATCH', /\/plans\/1\/needed_positions\/900$/, { data: { id: '900' } })
  const r = await setSpotCount('1', '900', 4, 2)
  assert.deepEqual(r, { teamId: '60', team: 'Lobby', position: 'Check-In', neededId: '900', before: 2, quantity: 4 })
  assert.deepEqual(writes()[0].body.data.attributes, { quantity: 4 })
})

test('zero removes the open spots', async () => {
  setup({ needed: [['900', '60', 'Check-In', 2]] })
  on('DELETE', /\/plans\/1\/needed_positions\/900$/, null, 204)
  const r = await setSpotCount('1', '900', 0, 2)
  assert.equal(r.quantity, 0)
  assert.equal(writes().length, 1)
  assert.equal(writes()[0].method, 'DELETE')
})

test('saves nothing if someone changed or filled the spots since', async () => {
  setup({ needed: [['900', '60', 'Check-In', 1]] })
  await assert.rejects(setSpotCount('1', '900', 3, 2), /changed/)
  await assert.rejects(setSpotCount('1', '901', 3, 1), /changed/)
  assert.equal(writes().length, 0)
})
