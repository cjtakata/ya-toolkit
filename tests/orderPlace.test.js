// Where a dragged order item lands (src/components/orderPlace.js).
// Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { placeAfter } from '../src/components/orderPlace.js'

// h1 and h2 are headings; a–d are items.
const order = ['h1', 'a', 'b', 'h2', 'c', 'd']

test('drag down: lands after the last row above it', () => {
  assert.deepEqual(placeAfter(order, 'a', ['h1', 'b', 'h2', 'c']), ['h1', 'b', 'h2', 'c', 'a', 'd'])
})

test('drag up across a heading: lands in that section', () => {
  assert.deepEqual(placeAfter(order, 'c', ['h1', 'a']), ['h1', 'a', 'c', 'b', 'h2', 'd'])
  assert.deepEqual(placeAfter(order, 'c', ['h1', 'a', 'b', 'h2']), order)
})

test('right under a heading: top of that section', () => {
  assert.deepEqual(placeAfter(order, 'd', ['h1', 'a', 'b', 'h2']), ['h1', 'a', 'b', 'h2', 'd', 'c'])
})

test('to the very top, or under a section with no heading in Planning Center', () => {
  assert.deepEqual(placeAfter(['a', 'b', 'h1', 'c'], 'c', []), ['c', 'a', 'b', 'h1'])
  assert.deepEqual(placeAfter(['a', 'b', 'h1', 'c'], 'c', ['']), ['c', 'a', 'b', 'h1'])
})

test('an empty section stays put: dropping at the end of the section above keeps it above that heading', () => {
  // h2 has no items, so it isn't on screen.
  assert.deepEqual(placeAfter(['h1', 'a', 'b', 'h2', 'h3', 'c'], 'c', ['h1', 'a', 'b']), ['h1', 'a', 'b', 'c', 'h2', 'h3'])
})

test('a row it can\'t find gives nothing to save', () => {
  assert.equal(placeAfter(order, 'a', ['zz']), null)
})
