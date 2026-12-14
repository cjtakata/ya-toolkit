// Before / during / after marking for moved service order items
// (api/_lib/servicePosition.js). Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { positionChanges, movedIds } from '../api/_lib/servicePosition.js'

// A plan like Thursday's: a PRE-SERVICE header marked during (as Planning
// Center often has it), pre items, the service, then post items.
const plan = [
  { id: 'H1', type: 'header', position: 'during' },   // PRE-SERVICE
  { id: 'p1', type: 'item', position: 'pre' },
  { id: 'p2', type: 'item', position: 'pre' },
  { id: 'H2', type: 'header', position: 'during' },   // SERVICE
  { id: 'd1', type: 'item', position: 'during' },
  { id: 'msg', type: 'item', position: 'during' },    // Message
  { id: 'close', type: 'item', position: 'during' },  // Close Worship
  { id: 'H3', type: 'header', position: 'during' },   // POST SERVICE
  { id: 'q1', type: 'item', position: 'post' },
  { id: 'q2', type: 'item', position: 'post' },
]
const ids = plan.map(p => p.id)
const move = (id, afterId) => {
  const rest = ids.filter(x => x !== id)
  const at = afterId ? rest.indexOf(afterId) + 1 : 0
  return [...rest.slice(0, at), id, ...rest.slice(at)]
}

test('an item added at the end and dragged up under Message becomes during', () => {
  const added = [...plan, { id: 'sgd', type: 'item', position: 'post' }]
  const next = [...ids.slice(0, 6), 'sgd', ...ids.slice(6)]
  assert.deepEqual(positionChanges(added, next), [{ id: 'sgd', position: 'during' }])
})

test('a service item dragged into the post-service section becomes post', () => {
  assert.deepEqual(positionChanges(plan, move('d1', 'q1')), [{ id: 'd1', position: 'post' }])
})

test('a service item dragged into pre-service becomes pre', () => {
  assert.deepEqual(positionChanges(plan, move('close', 'p1')), [{ id: 'close', position: 'pre' }])
})

test('moving within the same part changes nothing', () => {
  assert.deepEqual(positionChanges(plan, move('d1', 'msg')), [])
  assert.deepEqual(positionChanges(plan, move('q2', 'H3')), [])
  assert.deepEqual(positionChanges(plan, ids), [])
})

test('at a boundary the item keeps its own marking', () => {
  // Last service item dropped right under the POST SERVICE heading, still
  // above every post item: during fits between during and post.
  assert.deepEqual(positionChanges(plan, move('close', 'H3')), [])
  // First post item dropped just above the heading: post still fits.
  assert.deepEqual(positionChanges(plan, move('q1', 'close')), [])
})

test('to the very top or the very bottom', () => {
  assert.deepEqual(positionChanges(plan, move('msg', null)), [{ id: 'msg', position: 'pre' }])
  assert.deepEqual(positionChanges(plan, move('p1', 'q2')), [{ id: 'p1', position: 'post' }])
})

test('headers are never changed', () => {
  assert.deepEqual(positionChanges(plan, move('H3', 'p1')), [])
})

test('only moved items change, not items already out of place elsewhere', () => {
  const messy = plan.map(p => (p.id === 'msg' ? { ...p, position: 'post' } : p))
  assert.deepEqual(positionChanges(messy, move('q2', 'q1')), [])
})

test('Undo moves it back: the item takes the marking of where it lands again', () => {
  const moved = move('d1', 'q1')
  const after = plan.map(p => (p.id === 'd1' ? { ...p, position: 'post' } : p))
  const order = moved.map(id => after.find(p => p.id === id))
  assert.deepEqual(positionChanges(order, ids), [{ id: 'd1', position: 'during' }])
})

test('movedIds finds the one dragged item', () => {
  assert.deepEqual([...movedIds(ids, move('q1', 'd1'))], ['q1'])
  assert.deepEqual([...movedIds(ids, ids)], [])
})
