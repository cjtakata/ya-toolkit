// The tab bar's people search (src/components/findPeople.js). Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findPeople, pushRecent } from '../src/components/findPeople.js'

const people = [
  { id: '1', name: 'Jade Morales',   phone: '(425) 555-0101', status: 'Active YA' },
  { id: '2', name: 'Jason Pham',     phone: '206-555-0199',   status: 'YA Leader' },
  { id: '3', name: 'Benjamin James', phone: null,             status: 'Active YA' },
  { id: '4', name: 'Jasmine Ortiz',  phone: '4255550123',     status: 'Archived' },
  { id: '5', name: 'Sam Nguyen',     phone: '+1 425 555 0177', status: 'Active YA' },
]
const names = r => r.map(p => p.name)

test('empty query finds nobody', () => {
  assert.deepEqual(findPeople(people, '   '), [])
})

test('names that start with the query come first, archived last', () => {
  assert.deepEqual(names(findPeople(people, 'ja')), ['Jade Morales', 'Jason Pham', 'Benjamin James', 'Jasmine Ortiz'])
})

test('each word can start any part of the name', () => {
  assert.deepEqual(names(findPeople(people, 'ja mo')), ['Jade Morales'])
  assert.deepEqual(names(findPeople(people, 'pham')), ['Jason Pham'])
})

test('a match inside a name still counts', () => {
  assert.deepEqual(names(findPeople(people, 'uye')), ['Sam Nguyen'])
})

test('phone digits match whatever the punctuation', () => {
  assert.deepEqual(names(findPeople(people, '425 555')), ['Jade Morales', 'Sam Nguyen', 'Jasmine Ortiz'])
  assert.deepEqual(names(findPeople(people, '0199')), ['Jason Pham'])
  assert.deepEqual(findPeople(people, '42'), [])   // too few digits
})

test('recent list keeps newest first, no repeats, capped', () => {
  globalThis.localStorage = { setItem() {} }
  let r = []
  for (const id of [1, 2, 3, 2]) r = pushRecent(r, id, 3)
  assert.deepEqual(r, ['2', '3', '1'])
  r = pushRecent(r, 4, 3)
  assert.deepEqual(r, ['4', '2', '3'])
})
