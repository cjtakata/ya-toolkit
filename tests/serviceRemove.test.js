// Taking someone off their spot (removeMember in api/_lib/services.js),
// against a stubbed fetch. Nothing reaches Planning Center.
// Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { removeMember } from '../api/_lib/services.js'

let calls, routes, deleted
beforeEach(() => {
  calls = []; routes = []; deleted = false
  globalThis.fetch = async (url, opts = {}) => {
    const method = opts.method || 'GET'
    calls.push({ method, url: String(url), body: opts.body ? JSON.parse(opts.body) : null })
    const hit = routes.find(r => r.method === method && r.match.test(String(url)))
    if (!hit) return new Response('not stubbed', { status: 404 })
    if (hit.status === 204) { if (method === 'DELETE') deleted = true; return new Response(null, { status: 204 }) }
    const body = typeof hit.body === 'function' ? hit.body(String(url)) : hit.body
    return new Response(JSON.stringify(body), { status: hit.status || 200 })
  }
})
const on = (method, match, body, status) => routes.push({ method, match, body, status })
const writes = () => calls.filter(c => c.method !== 'GET')

const AHEAD = '2099-12-18T02:00:00Z', GONE = '2001-12-18T02:00:00Z'
const pos = (id, name) => ({ type: 'TeamPosition', id, attributes: { name, sequence: 1 } })

// Hannah (member 900) plays Vocals on Band (50). autoReopen: Planning Center
// opens the spot by itself once she's gone.
function setup({ startsAt = AHEAD, autoReopen = false, member = true } = {}) {
  on('GET', /\/plans\/1\?include=plan_times$/, {
    data: { id: '1', type: 'Plan', attributes: { sort_date: startsAt }, relationships: { plan_times: { data: [{ type: 'PlanTime', id: 't1' }] } } },
    included: [{ type: 'PlanTime', id: 't1', attributes: { time_type: 'service', name: 'Service', starts_at: startsAt, ends_at: null } }],
  })
  if (member) on('GET', /\/team_members\/900\?include=team$/, {
    data: { id: '900', type: 'PlanPerson', attributes: { name: 'Hannah Lleras', status: 'C', team_position_name: 'Vocals' },
      relationships: { person: { data: { id: '7' } }, team: { data: { type: 'Team', id: '50' } } } },
  })
  on('DELETE', /\/team_members\/900$/, null, 204)
  on('GET', /\/plans\/1\/needed_positions/, () => ({
    data: deleted && autoReopen
      ? [{ id: 'n1', attributes: { team_position_name: 'Vocals', quantity: 1 }, relationships: { team: { data: { type: 'Team', id: '50' } } } }]
      : [],
    included: [{ type: 'Team', id: '50', attributes: { name: 'Band' } }],
  }))
  on('GET', /\/teams\?include=team_positions/, {
    data: [{ type: 'Team', id: '50', attributes: { name: 'Band', schedule_to: 'plan' }, relationships: { team_positions: { data: [{ type: 'TeamPosition', id: 'p1' }] } } }],
    included: [pos('p1', 'Vocals')],
  })
  on('POST', /\/plans\/1\/needed_positions$/, { data: { id: 'n9', attributes: { quantity: 1 } } })
}

test('removes them and leaves their spot open', async () => {
  setup()
  const out = await removeMember('1', '900')
  assert.equal(out.name, 'Hannah Lleras')
  assert.equal(out.position, 'Vocals')
  assert.equal(out.reopened, true)
  assert.deepEqual(writes().map(c => c.method), ['DELETE', 'POST'])
  assert.equal(writes()[1].body.data.attributes.quantity, 1)
})

test('does not open a second spot when Planning Center already reopened it', async () => {
  setup({ autoReopen: true })
  const out = await removeMember('1', '900')
  assert.equal(out.reopened, true)
  assert.deepEqual(writes().map(c => c.method), ['DELETE'])
})

test('reopen off: only takes them off', async () => {
  setup()
  const out = await removeMember('1', '900', { reopen: false })
  assert.equal(out.reopened, false)
  assert.deepEqual(writes().map(c => c.method), ['DELETE'])
})

test('nothing changes on a past service, or when they are already gone', async () => {
  setup({ startsAt: GONE })
  await assert.rejects(removeMember('1', '900'), /past/)
  assert.equal(writes().length, 0)
  routes = []; setup({ member: false })
  await assert.rejects(removeMember('1', '900'), /changed/)
  assert.equal(writes().length, 0)
  await assert.rejects(removeMember('1', 'x'), /bad member/)
})
