// Editing, adding, deleting and moving service order items (api/_lib/services.js):
// updateItem, addItem, deleteItem, reorderItems and canEditServices, against a stubbed fetch. Nothing reaches Planning Center.
// Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { updateItem, canEditServices, itemNotesOf, addItem, deleteItem, reorderItems } from '../api/_lib/services.js'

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
    return new Response(JSON.stringify(hit.body), { status: hit.status || 200 })
  }
})
const on = (method, match, body, status) => routes.push({ method, match, body, status })
const writes = () => calls.filter(c => c.method !== 'GET')

const item = ({ type = 'item', title = 'Welcome', length = 300, description = 'Say hi', notes = [] } = {}) => ({
  data: {
    id: '9', type: 'Item',
    attributes: { item_type: type, title, length, description },
    relationships: { item_notes: { data: notes.map(n => ({ type: 'ItemNote', id: n.id })) } },
  },
  included: notes.map(n => ({ type: 'ItemNote', id: n.id, attributes: { category_name: n.cat, content: n.content } })),
})
const ITEM = /\/plans\/1\/items\/9\?include=item_notes$/

test('itemNotesOf picks only this item\'s notes', () => {
  const { data, included } = item({ notes: [{ id: '5', cat: 'Person', content: ' Connor ' }] })
  included.push({ type: 'ItemNote', id: '77', attributes: { category_name: 'Band', content: 'x' } })
  assert.deepEqual(itemNotesOf(data, included), [{ id: '5', category: 'Person', content: 'Connor' }])
})

test('changes only what changed, in one PATCH', async () => {
  on('GET', ITEM, item())
  on('PATCH', /\/items\/9$/, { data: {} })
  await updateItem('1', '9', { title: 'Welcome & announcements', length: 300, note: 'Say hi' },
    { title: 'Welcome', length: 300, note: 'Say hi', person: '' })
  assert.equal(writes().length, 1)
  assert.deepEqual(writes()[0].body.data.attributes, { title: 'Welcome & announcements' })
})

test('refuses when Planning Center changed since the app loaded it', async () => {
  on('GET', ITEM, item({ title: 'Welcome (new)' }))
  await assert.rejects(updateItem('1', '9', { note: 'x' }, { title: 'Welcome', length: 300, note: 'Say hi', person: '' }), /changed/)
  assert.equal(writes().length, 0)
})

test('person: edits the existing Person note', async () => {
  on('GET', ITEM, item({ notes: [{ id: '5', cat: 'Person', content: 'Connor' }] }))
  on('PATCH', /\/item_notes\/5$/, { data: {} })
  await updateItem('1', '9', { person: 'Sam' }, { person: 'Connor' })
  assert.deepEqual(writes().map(c => [c.method, c.body?.data?.attributes]), [['PATCH', { content: 'Sam' }]])
})

test('person: adds a Person note when there is none', async () => {
  on('GET', ITEM, item({ notes: [{ id: '6', cat: 'Band', content: 'Full band' }] }))
  on('GET', /item_note_categories/, { data: [{ id: '40', attributes: { name: 'Band' } }, { id: '41', attributes: { name: 'Person' } }] })
  on('POST', /\/items\/9\/item_notes$/, { data: {} })
  await updateItem('1', '9', { person: 'Sam' }, { person: '' })
  assert.equal(writes().length, 1)
  assert.deepEqual(writes()[0].body.data.attributes, { content: 'Sam', item_note_category_id: '41' })
})

test('person: clearing it deletes the note (204, no body)', async () => {
  on('GET', ITEM, item({ notes: [{ id: '5', cat: 'Person', content: 'Connor' }] }))
  on('DELETE', /\/item_notes\/5$/, null, 204)
  await updateItem('1', '9', { person: '  ' }, { person: 'Connor' })
  assert.deepEqual(writes().map(c => c.method), ['DELETE'])
})

test('song titles and headers are left alone; bad input is refused', async () => {
  on('GET', ITEM, item({ type: 'song', title: 'Firm Foundation' }))
  await updateItem('1', '9', { title: 'Something else' }, null)
  assert.equal(writes().length, 0)

  routes = []
  on('GET', ITEM, item({ type: 'header', title: 'Pre-service' }))
  await assert.rejects(updateItem('1', '9', { title: 'x' }), /bad item/)

  routes = []
  on('GET', ITEM, item())
  await assert.rejects(updateItem('1', '9', { title: '   ' }), /needs title/)
  await assert.rejects(updateItem('1', '9', { length: -60 }), /bad length/)
  await assert.rejects(updateItem('1', '../9', {}), /bad item/)
  assert.equal(writes().length, 0)
})

test('Undo: putting the old values back passes the check', async () => {
  // After a save of title + length, Undo sends the old values with the saved
  // ones as `before`.
  on('GET', ITEM, item({ title: 'Welcome & announcements', length: 420 }))
  on('PATCH', /\/items\/9$/, { data: {} })
  await updateItem('1', '9', { title: 'Welcome', length: 300 },
    { title: 'Welcome & announcements', length: 420, note: 'Say hi', person: '' })
  assert.deepEqual(writes()[0].body.data.attributes, { title: 'Welcome', length: 300 })
})

test('who can edit: viewers never, admins always, others by their Services permission', async () => {
  assert.equal(await canEditServices({ id: '1', role: 'viewer' }, true), false)
  assert.equal(await canEditServices({ id: '2', role: 'leader' }, true), true)
  assert.equal(calls.length, 0)

  on('GET', /\/services\/v2\/people\/3$/, { data: { attributes: { permissions: 'Editor' } } })
  on('GET', /\/services\/v2\/people\/4$/, { data: { attributes: { permissions: 'Scheduler' } } })
  assert.equal(await canEditServices({ id: '3', role: 'leader' }), true)
  assert.equal(await canEditServices({ id: '4', role: 'leader' }), false)
  assert.equal(await canEditServices({ id: '5', role: 'leader' }), false)   // not in Services (404)
})

// ── Adding and deleting ────────────────────────────────────────────

test('add: goes right below the item it was added from, in the same part of the service', async () => {
  on('GET', /\/plans\/1\/items\/9$/, { data: { id: '9', attributes: { sequence: 4, service_position: 'pre' } } })
  on('POST', /\/plans\/1\/items$/, { data: { id: '77' } })
  on('GET', /item_note_categories/, { data: [{ id: '41', attributes: { name: 'Person' } }] })
  on('POST', /\/items\/77\/item_notes$/, { data: {} })
  const out = await addItem('1', { title: ' Baptism ', length: 600, note: 'Pool', person: 'Sam' }, '9')
  assert.deepEqual(out, { id: '77' })
  const [item, note] = writes()
  assert.deepEqual(item.body.data.attributes, { title: 'Baptism', length: 600, description: 'Pool', sequence: 5, service_position: 'pre' })
  assert.deepEqual(note.body.data.attributes, { content: 'Sam', item_note_category_id: '41' })
})

test('add: at the end when there is nothing to add below; needs a title', async () => {
  on('POST', /\/plans\/1\/items$/, { data: { id: '78' } })
  await addItem('1', { title: 'Welcome' })
  assert.deepEqual(writes()[0].body.data.attributes, { title: 'Welcome', length: 0, description: '' })
  await assert.rejects(addItem('1', { title: '  ' }), /needs title/)
  await assert.rejects(addItem('1', { title: 'x' }, '9; DROP'), /bad item/)
  assert.equal(writes().length, 1)
})

test('delete: removes the item, but not a header or one that changed', async () => {
  on('GET', /\/plans\/1\/items\/9$/, { data: { id: '9', attributes: { item_type: 'item', title: 'Welcome' } } })
  on('DELETE', /\/plans\/1\/items\/9$/, null, 204)
  await deleteItem('1', '9', { title: 'Welcome' })
  assert.deepEqual(writes().map(c => c.method), ['DELETE'])

  calls = []
  await assert.rejects(deleteItem('1', '9', { title: 'Announcements' }), /changed/)
  routes = []
  on('GET', /\/plans\/1\/items\/9$/, { data: { id: '9', attributes: { item_type: 'header', title: 'Pre-service' } } })
  await assert.rejects(deleteItem('1', '9'), /bad item/)
  routes = []
  await assert.rejects(deleteItem('1', '9', { title: 'Welcome' }), /changed/)   // already gone (404)
  assert.equal(writes().length, 0)
})

const planItems = ids => ({ data: ids.map((id, n) => ({ id, type: 'Item', attributes: { sequence: n + 1 } })), links: {} })
const ITEMS = /\/plans\/1\/items\?per_page=100$/

test('move: sends every item id, headers included, in the new order', async () => {
  on('GET', ITEMS, planItems(['10', '11', '12', '13']))
  on('POST', /\/plans\/1\/item_reorder$/, { data: [] })
  const out = await reorderItems('1', ['10', '12', '11', '13'], ['10', '11', '12', '13'])
  assert.deepEqual(out, { moved: true, positions: [] })
  assert.equal(writes().length, 1)
  assert.deepEqual(writes()[0].body.data.attributes.sequence, ['10', '12', '11', '13'])
})

test('move: an item dragged up into the service is marked during, so its time shows', async () => {
  const pos = { 10: 'during', 11: 'during', 12: 'post', 13: 'post' }
  on('GET', ITEMS, { data: ['10', '11', '12', '13'].map((id, n) => ({ id, type: 'Item',
    attributes: { sequence: n + 1, item_type: 'item', service_position: pos[id] } })), links: {} })
  on('POST', /\/plans\/1\/item_reorder$/, { data: [] })
  on('PATCH', /\/plans\/1\/items\/13$/, { data: {} })
  const out = await reorderItems('1', ['10', '13', '11', '12'], ['10', '11', '12', '13'])
  assert.deepEqual(out, { moved: true, positions: [{ id: '13', position: 'during' }] })
  assert.deepEqual(writes().map(c => [c.method, c.url.replace(/^.*\/plans\/1\//, '')]),
    [['POST', 'item_reorder'], ['PATCH', 'items/13']])
  assert.deepEqual(writes()[1].body.data.attributes, { service_position: 'during' })
})

test('move: refuses when the order changed since the app loaded it, or the list is off', async () => {
  on('GET', ITEMS, planItems(['10', '11', '12']))
  await assert.rejects(reorderItems('1', ['11', '10', '12'], ['11', '10', '12']), /changed/)
  await assert.rejects(reorderItems('1', ['11', '10'], ['10', '11', '12']), /changed/)
  await assert.rejects(reorderItems('1', ['11', '11', '12'], ['10', '11', '12']), /changed/)
  await assert.rejects(reorderItems('1', ['11', '10', '99'], ['10', '11', '12']), /changed/)
  await assert.rejects(reorderItems('1', ['11', 'x', '12'], ['10', '11', '12']), /bad order/)
  await assert.rejects(reorderItems('1', [], []), /bad order/)
  assert.equal(writes().length, 0)
})

test('move: nothing is sent when the order is the same; Undo puts the old order back', async () => {
  on('GET', ITEMS, planItems(['10', '11', '12']))
  on('POST', /\/plans\/1\/item_reorder$/, { data: [] })
  assert.deepEqual(await reorderItems('1', ['10', '11', '12'], ['10', '11', '12']), { moved: false })
  assert.equal(writes().length, 0)
  routes.length = 0
  on('GET', ITEMS, planItems(['11', '10', '12']))
  on('POST', /\/plans\/1\/item_reorder$/, { data: [] })
  await reorderItems('1', ['10', '11', '12'], ['11', '10', '12'])
  assert.deepEqual(writes()[0].body.data.attributes.sequence, ['10', '11', '12'])
})
