// Who counts as a Services editor or scheduler (api/_lib/services.js):
// Planning Center's level on the YA service type, else on its nearest folder,
// else the person's org-wide level. Against a stubbed fetch; nothing reaches
// Planning Center.
// Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { canEditServices, canScheduleServices, effectiveLevel, forgetServicesLevels } from '../api/_lib/services.js'

const TYPE = '1084704'   // ministry.config.js services.serviceType
let routes, calls
beforeEach(() => {
  forgetServicesLevels()
  routes = []
  calls = []
  globalThis.fetch = async (url, opts = {}) => {
    calls.push(String(url))
    const hit = routes.find(r => r.match.test(String(url)))
    if (!hit) return new Response('not stubbed', { status: 404 })
    return new Response(JSON.stringify(hit.body), { status: hit.status || 200 })
  }
})
const on = (match, body, status) => routes.push({ match, body, status })

// The YA service type sits in folder 50 ("Venture YA"), which sits in folder 60 ("Ministries").
const folders = () => {
  on(new RegExp(`/service_types/${TYPE}\\?include=path$`), {
    data: { id: TYPE, type: 'ServiceType', relationships: { parent: { data: { type: 'Folder', id: '50' } } } },
  })
  on(/\/services\/v2\/folders\/50$/, { data: { id: '50', relationships: { parent: { data: { type: 'Folder', id: '60' } } } } })
  on(/\/services\/v2\/folders\/60$/, { data: { id: '60', relationships: { parent: { data: null } } } })
}
const person = (id, org) => on(new RegExp(`/services/v2/people/${id}$`), { data: { id, attributes: { permissions: org } } })
const perms = (id, list) => on(new RegExp(`/services/v2/people/${id}/service_permissions`), {
  data: list.map((p, i) => ({
    id: String(i + 1), type: 'ServicePermission',
    attributes: { level: p.level, service_type_id: p.type ? Number(p.type) : null, service_folder_id: p.folder ? Number(p.folder) : null },
  })),
})
const leader = id => ({ id, role: 'leader' })

test('an Editor on the YA service type can edit, though only a Viewer org-wide', async () => {
  folders(); person('41', 'Viewer'); perms('41', [{ level: 'Editor', type: TYPE }])
  assert.equal(await canEditServices(leader('41')), true)
  assert.equal(await canScheduleServices(leader('41')), true)
})

test('an Editor on the folder the YA service type is in can edit', async () => {
  folders(); person('42', 'Viewer'); perms('42', [{ level: 'Editor', folder: '50' }])
  assert.equal(await canEditServices(leader('42')), true)
})

test('the nearest folder wins over one further up', async () => {
  folders(); person('43', 'Viewer')
  perms('43', [{ level: 'Administrator', folder: '60' }, { level: 'Scheduler', folder: '50' }])
  assert.equal(await canEditServices(leader('43')), false)
  assert.equal(await canScheduleServices(leader('43')), true)
})

test('the service type wins over its folder, also when it is lower', async () => {
  folders(); person('44', 'Editor')
  perms('44', [{ level: 'Editor', folder: '50' }, { level: 'Viewer', type: TYPE }])
  assert.equal(await canEditServices(leader('44')), false)
  assert.equal(await canScheduleServices(leader('44')), false)
})

test('levels on other service types or folders don\'t count', async () => {
  folders(); person('45', 'Viewer')
  perms('45', [{ level: 'Administrator', type: '339129' }, { level: 'Editor', folder: '77' }])
  assert.equal(await canEditServices(leader('45')), false)
})

test('with nothing set on the folder or service type, the org-wide level counts (as before)', async () => {
  folders(); person('46', 'Editor'); perms('46', [])
  assert.equal(await canEditServices(leader('46')), true)
  folders(); person('47', 'Scheduler')   // and the permissions list didn't answer
  assert.equal(await canEditServices(leader('47')), false)
  assert.equal(await canScheduleServices(leader('47')), true)
})

test('viewers in the Toolkit and admins are decided without asking Planning Center', async () => {
  assert.equal(await canEditServices({ id: '48', role: 'viewer' }), false)
  assert.equal(await canEditServices(leader('48'), true), true)
  assert.equal(calls.length, 0)
})

test('the answer is kept a few minutes, so Planning Center is asked once', async () => {
  folders(); person('49', 'Viewer'); perms('49', [{ level: 'Editor', type: TYPE }])
  await canEditServices(leader('49'))
  const asked = calls.length
  await canEditServices(leader('49'))
  await canScheduleServices(leader('49'))
  assert.equal(calls.length, asked)
})

test('without a parent link, the folders come from the service type\'s path', async () => {
  on(new RegExp(`/service_types/${TYPE}\\?include=path$`), {
    data: { id: TYPE, type: 'ServiceType', relationships: {} },
    included: [{ type: 'ServiceTypePath', id: TYPE, attributes: { path: ['Venture YA', 'Venture YA Services'] } }],
  })
  on(/\/services\/v2\/folders\?per_page=100$/, { data: [
    { id: '50', attributes: { name: 'Venture YA' } },
    { id: '70', attributes: { name: 'Sunday' } },
  ] })
  person('51', 'Viewer'); perms('51', [{ level: 'Editor', folder: '50' }])
  assert.equal(await canEditServices(leader('51')), true)
})

test('effectiveLevel: service type, then nearest folder, then org-wide', () => {
  const p = [{ level: 'scheduler', typeId: '', folderId: '60' }, { level: 'editor', typeId: '', folderId: '50' }]
  assert.deepEqual(effectiveLevel('viewer', p, TYPE, ['50', '60']), { level: 'editor', from: 'folder 50' })
  assert.deepEqual(effectiveLevel('viewer', [], TYPE, ['50']), { level: 'viewer', from: 'org-wide' })
  assert.deepEqual(effectiveLevel('editor', [{ level: 'viewer', typeId: TYPE, folderId: '' }], TYPE, []),
    { level: 'viewer', from: 'service type' })
})
