// People page "Last checked in" filter (src/components/attendance.js).
// Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LAST_SEEN_OPTIONS, seenWithin, todayThere } from '../src/components/attendance.js'

const TODAY = '2026-12-05'
const person = (...visits) => ({ id: '1', name: 'Test', visits })

test('options: any time, 30 days, 2 months, 3 months', () => {
  assert.deepEqual(LAST_SEEN_OPTIONS.map(o => o.key), ['all', '30', '60', '90'])
  assert.equal(LAST_SEEN_OPTIONS[0].label, 'Any time')
})

test('any time keeps everyone, even people with no check-ins', () => {
  assert.equal(seenWithin(person(), 'all', TODAY), true)
  assert.equal(seenWithin({ id: '2' }, 'all', TODAY), true)
  assert.equal(seenWithin(person('2025-01-02'), 'all', TODAY), true)
})

test('last 30 days counts today back to 30 days ago, by the newest visit', () => {
  assert.equal(seenWithin(person(TODAY), '30', TODAY), true)
  assert.equal(seenWithin(person('2026-12-03', '2026-09-01'), '30', TODAY), true)
  assert.equal(seenWithin(person('2026-11-05'), '30', TODAY), true)    // 30 days ago
  assert.equal(seenWithin(person('2026-11-04'), '30', TODAY), false)   // 31 days ago
})

test('2 months is 60 days, 3 months is 90 days', () => {
  assert.equal(seenWithin(person('2026-10-06'), '60', TODAY), true)    // 60 days
  assert.equal(seenWithin(person('2026-10-05'), '60', TODAY), false)
  assert.equal(seenWithin(person('2026-09-06'), '90', TODAY), true)    // 90 days
  assert.equal(seenWithin(person('2026-09-05'), '90', TODAY), false)
})

test('people who never checked in drop out of a time window', () => {
  assert.equal(seenWithin(person(), '30', TODAY), false)
  assert.equal(seenWithin({ id: '2' }, '90', TODAY), false)
})

test('an unknown key filters nothing', () => {
  assert.equal(seenWithin(person(), 'bogus', TODAY), true)
})

test('today is the Pacific date', () => {
  // 7 PM Pacific on Dec 4 is already Dec 5 in UTC
  assert.equal(todayThere(new Date('2026-12-05T03:00:00Z')), '2026-12-04')
})
