// Background refresh helpers (src/components/freshness.js).
// Run: npm install, then npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keepSame, updatedLabel, isDue } from '../src/components/freshness.js'

test('keepSame returns the old list when nothing changed', () => {
  const prev = [{ id: '1', name: 'Ana' }, { id: '2', name: 'Ben' }]
  const next = JSON.parse(JSON.stringify(prev))
  assert.equal(keepSame(prev, next), prev)
})

test('keepSame keeps unchanged rows and swaps only the changed one', () => {
  const prev = [{ cardId: 'a', state: 'waiting' }, { cardId: 'b', state: 'waiting' }]
  const next = [{ cardId: 'a', state: 'waiting' }, { cardId: 'b', state: 'claimed' }]
  const out = keepSame(prev, next)
  assert.notEqual(out, prev)
  assert.equal(out[0], prev[0])
  assert.notEqual(out[1], prev[1])
  assert.equal(out[1].state, 'claimed')
})

test('keepSame notices new, removed and reordered rows', () => {
  const a = { id: 1 }, b = { id: 2 }
  assert.deepEqual(keepSame([a, b], [{ id: 1 }]), [{ id: 1 }])
  const added = keepSame([a], [{ id: 1 }, { id: 3 }])
  assert.equal(added[0], a); assert.equal(added.length, 2)
  const moved = keepSame([a, b], [{ id: 2 }, { id: 1 }])
  assert.notEqual(moved, undefined); assert.equal(moved[0], b); assert.equal(moved[1], a)
})

test('keepSame on a single object', () => {
  const prev = { id: '9', sections: [{ items: [1, 2] }] }
  assert.equal(keepSame(prev, JSON.parse(JSON.stringify(prev))), prev)
  const next = { id: '9', sections: [{ items: [1] }] }
  assert.equal(keepSame(prev, next), next)
  assert.deepEqual(keepSame(null, next), next)
})

test('updatedLabel', () => {
  const now = Date.parse('2026-12-11T23:50:00Z')
  assert.equal(updatedLabel(null, now), '')
  assert.equal(updatedLabel(now - 10_000, now), 'Updated just now')
  assert.equal(updatedLabel(now - 60_000, now), 'Updated 1 min ago')
  assert.equal(updatedLabel(now - 4 * 60_000, now), 'Updated 4 min ago')
  assert.match(updatedLabel(now - 2 * 3600_000, now), /^Updated (at \d{1,2}:\d\d [AP]M|[A-Z][a-z]{2} \d{1,2})$/)
})

test('isDue waits for a first load and for the gap', () => {
  const now = 1_000_000
  assert.equal(isDue({ updatedAt: null, gap: 1000, now }), false)
  assert.equal(isDue({ updatedAt: now - 500, gap: 1000, now }), false)
  assert.equal(isDue({ updatedAt: now - 1500, gap: 1000, now }), true)
  // a failed try a moment ago holds off the next one
  assert.equal(isDue({ updatedAt: now - 5000, triedAt: now - 200, gap: 1000, now }), false)
})
