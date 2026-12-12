// Putting someone on an open spot (api/_lib/services.js): spotCandidates,
// schedulePerson, unschedulePerson and canScheduleServices, against a stubbed
// fetch. Nothing reaches Planning Center.
// Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { spotCandidates, schedulePerson, unschedulePerson, canScheduleServices, canEditServices, blockoutDuring } from '../api/_lib/services.js'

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

const START = '2099-12-18T02:00:00Z', END = '2099-12-18T04:00:00Z'
const person = (id, name) => ({ type: 'Person', id, attributes: { full_name: name, photo_thumbnail_url: null } })

// Plan 1 on Dec 17, 2099: Band (team 50) needs one Vocals.
//   2 Natalie: on the plan (confirmed). 3 Althea: said no. 4 Kaimee: blocked out.
//   1 Hannah: free. 5 Zach: plays Cajon, not Vocals.
function plan1({ needed = true, blockouts = {} } = {}) {
  on('GET', /\/plans\/1\?include=plan_times$/, {
    data: { id: '1', type: 'Plan', attributes: { sort_date: START }, relationships: { plan_times: { data: [{ type: 'PlanTime', id: 't1' }] } } },
    included: [{ type: 'PlanTime', id: 't1', attributes: { time_type: 'service', name: 'Service', starts_at: START, ends_at: END } }],
  })
  on('GET', /\/plans\/1\/needed_positions/, {
    data: needed ? [{ id: 'n1', attributes: { team_position_name: 'Vocals', quantity: 1 }, relationships: { team: { data: { type: 'Team', id: '50' } } } }] : [],
    included: [{ type: 'Team', id: '50', attributes: { name: 'Band' } }],
  })
  on('GET', /\/plans\/1\/team_members\?include=team/, {
    data: [
      { id: 'm2', attributes: { name: 'Natalie', status: 'C', team_position_name: 'Vocals' }, relationships: { person: { data: { id: '2' } }, team: { data: { id: '50' } } } },
      { id: 'm3', attributes: { name: 'Althea', status: 'D', team_position_name: 'Vocals' }, relationships: { person: { data: { id: '3' } }, team: { data: { id: '50' } } } },
    ],
    included: [{ type: 'Team', id: '50', attributes: { name: 'Band', sequence: 1 } }],
  })
  const assign = (id, pid, pos) => ({ id, type: 'PersonTeamPositionAssignment', relationships: { person: { data: { type: 'Person', id: pid } }, team_position: { data: { type: 'TeamPosition', id: pos } } } })
  on('GET', /\/teams\/50\/person_team_position_assignments/, {
    data: [assign('a1', '1', 'p1'), assign('a2', '2', 'p1'), assign('a3', '3', 'p1'), assign('a4', '4', 'p1'), assign('a5', '5', 'p2')],
    included: [
      person('1', 'Hannah Lleras'), person('2', 'Natalie LaMarche'), person('3', 'Althea Arnedo'), person('4', 'Kaimee Weller'), person('5', 'Zach Edwards'),
      { type: 'TeamPosition', id: 'p1', attributes: { name: 'Vocals' } }, { type: 'TeamPosition', id: 'p2', attributes: { name: 'Cajon' } },
    ],
  })
  on('GET', /\/teams\/50\/team_leaders/, { data: [{ id: 'l1', relationships: { person: { data: { type: 'Person', id: '2' } } } }], included: [person('2', 'Natalie LaMarche')] })
  on('GET', /\/people\/\d+\/blockouts\?/, url => {
    const id = url.match(/people\/(\d+)\//)[1]
    return { data: blockouts[id] || (id === '4'
      ? [{ id: 'b4', attributes: { repeat_frequency: 'no_repeat', starts_at: '2099-12-01T08:00:00Z', ends_at: '2100-03-01T08:00:00Z' } }]
      : []) }
  })
}

test('groups the people for a spot: free, on this service, can\'t make it', async () => {
  plan1()
  const r = await spotCandidates('1', '50', 'vocals', '99')
  assert.equal(r.position, 'Vocals')
  assert.equal(r.team, 'Band')
  assert.equal(r.wholeTeam, false)
  assert.deepEqual(r.respondsTo, { id: '2', name: 'Natalie LaMarche' })
  assert.deepEqual(r.people.map(p => [p.name, p.group]), [
    ['Hannah Lleras', 'free'], ['Natalie LaMarche', 'on'], ['Althea Arnedo', 'out'], ['Kaimee Weller', 'out'],
  ])
  assert.match(r.people.find(p => p.personId === '4').why, /^Blocked out Dec 1 to Mar 1$/)
  assert.equal(r.people.find(p => p.personId === '3').why, 'Said no to this service')
  assert.equal(writes().length, 0)
})

test('a repeating blockout counts when one of its dates covers the service', async () => {
  on('GET', /\/people\/7\/blockouts\?/, { data: [{ id: 'b7', attributes: { repeat_frequency: 'every_1', repeat_period: 'weekly', starts_at: '2020-01-01T00:00:00Z', ends_at: '2020-01-01T23:00:00Z' } }] })
  on('GET', /\/blockouts\/b7\/blockout_dates/, { data: [{ attributes: { starts_at_utc: '2099-12-17T08:00:00Z', ends_at_utc: '2099-12-18T07:59:00Z', starts_at: '2099-12-17T00:00:00Z', ends_at: '2099-12-17T23:59:00Z' } }] })
  assert.ok(await blockoutDuring('7', START, END))
  assert.equal(await blockoutDuring('7', '2099-12-25T02:00:00Z', '2099-12-25T04:00:00Z'), null)
})

test('asks a free person: one PlanPerson, Unconfirmed, replies to the team leader', async () => {
  plan1()
  on('POST', /\/plans\/1\/team_members$/, { data: { id: '777', type: 'PlanPerson' } })
  const r = await schedulePerson('1', { teamId: '50', position: 'Vocals', personId: '1', sendNow: true, note: ' See you at 6 ' }, '99')
  assert.deepEqual(r, { memberId: '777', personId: '1', name: 'Hannah Lleras', position: 'Vocals', team: 'Band', startsAt: START, sent: true })
  assert.equal(writes().length, 1)
  assert.deepEqual(writes()[0].body.data.attributes, {
    person_id: 1, team_id: 50, status: 'U', team_position_name: 'Vocals',
    prepare_notification: false, notes: 'See you at 6', responds_to_id: 2,
  })
})

test('send now off pencils them in', async () => {
  plan1()
  on('POST', /\/plans\/1\/team_members$/, { data: { id: '778' } })
  await schedulePerson('1', { teamId: '50', position: 'Vocals', personId: '1', sendNow: false }, '99')
  assert.equal(writes()[0].body.data.attributes.prepare_notification, true)
  assert.equal('notes' in writes()[0].body.data.attributes, false)
})

test('won\'t ask someone already on the service, blocked out, who said no, or not on the team', async () => {
  for (const [pid, msg] of [['2', /not free/], ['3', /not free/], ['4', /not free/], ['5', /not on team/], ['42', /not on team/]]) {
    routes = []; calls = []
    plan1()
    await assert.rejects(schedulePerson('1', { teamId: '50', position: 'Vocals', personId: pid, sendNow: true }, '99'), msg)
    assert.equal(writes().length, 0)
  }
})

test('won\'t ask when the spot is already filled', async () => {
  plan1({ needed: false })
  await assert.rejects(schedulePerson('1', { teamId: '50', position: 'Vocals', personId: '1', sendNow: true }), /filled/)
  assert.equal(writes().length, 0)
})

test('nobody set up for the position: offers the whole team', async () => {
  plan1()
  routes = routes.filter(r => !/needed_positions/.test(String(r.match)))
  on('GET', /\/plans\/1\/needed_positions/, {
    data: [{ id: 'n2', attributes: { team_position_name: 'Bass', quantity: 1 }, relationships: { team: { data: { type: 'Team', id: '50' } } } }],
    included: [{ type: 'Team', id: '50', attributes: { name: 'Band' } }],
  })
  const r = await spotCandidates('1', '50', 'Bass')
  assert.equal(r.wholeTeam, true)
  assert.ok(r.people.some(p => p.name === 'Zach Edwards' && p.group === 'free'))
})

test('Undo removes a request made moments ago, and nothing older or answered', async () => {
  on('GET', /\/team_members\/777$/, { data: { id: '777', attributes: { status: 'U', created_at: new Date().toISOString() } } })
  on('DELETE', /\/team_members\/777$/, null, 204)
  assert.deepEqual(await unschedulePerson('1', '777'), { removed: true })

  routes = []; calls = []
  on('GET', /\/team_members\/778$/, { data: { id: '778', attributes: { status: 'C', created_at: new Date().toISOString() } } })
  await assert.rejects(unschedulePerson('1', '778'), /changed/)
  routes = []
  on('GET', /\/team_members\/779$/, { data: { id: '779', attributes: { status: 'U', created_at: '2020-01-01T00:00:00Z' } } })
  await assert.rejects(unschedulePerson('1', '779'), /changed/)
  assert.equal(writes().length, 0)
})

test('schedulers can schedule but not edit the order', async () => {
  on('GET', /\/services\/v2\/people\/31$/, { data: { attributes: { permissions: 'Scheduler' } } })
  assert.equal(await canScheduleServices({ id: '31' }), true)
  assert.equal(await canEditServices({ id: '31' }), false)
  on('GET', /\/services\/v2\/people\/32$/, { data: { attributes: { permissions: 'Viewer' } } })
  assert.equal(await canScheduleServices({ id: '32' }), false)
  assert.equal(await canScheduleServices({ id: '32', role: 'viewer' }, true), false)
  assert.equal(await canScheduleServices({ id: '33' }, true), true)
})
