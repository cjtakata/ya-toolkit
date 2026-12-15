// Adding a song from the Planning Center library to a service order (api/_lib/songs.js):
// songLibrary, recentSongs, songChoices and addSong, against a stubbed fetch. Nothing reaches Planning Center.
// Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { songLibrary, recentSongs, songChoices, addSong, keyLabel, forgetSongs } from '../api/_lib/songs.js'

let calls, routes
beforeEach(() => {
  forgetSongs()
  calls = []
  routes = []
  globalThis.fetch = async (url, opts = {}) => {
    const method = opts.method || 'GET'
    calls.push({ method, url: String(url), body: opts.body ? JSON.parse(opts.body) : null })
    const hit = routes.find(r => r.method === method && r.match.test(String(url)))
    if (!hit) return new Response('not stubbed', { status: 404 })
    return new Response(JSON.stringify(typeof hit.body === 'function' ? hit.body(String(url)) : hit.body), { status: hit.status || 200 })
  }
})
const on = (method, match, body, status) => routes.push({ method, match, body, status })
const writes = () => calls.filter(c => c.method !== 'GET')

const song = (id, title, extra = {}) => ({ id, type: 'Song', attributes: { title, author: 'Someone', hidden: false, ...extra } })
const SONG = { data: song('50', 'Firm Foundation') }
const ARRS = {
  data: [
    { id: '7', type: 'Arrangement', attributes: { name: 'Cody Carnes', length: 290 }, relationships: { keys: { data: [{ type: 'Key', id: '71' }, { type: 'Key', id: '72' }] } } },
    { id: '8', type: 'Arrangement', attributes: { name: 'Old', length: 200, archived_at: '2024-01-01' }, relationships: { keys: { data: [] } } },
  ],
  included: [
    { id: '71', type: 'Key', attributes: { starting_key: 'C', name: '' } },
    { id: '72', type: 'Key', attributes: { starting_key: 'Bb', name: 'Female' } },
  ],
}

test('keyLabel shows the starting key, and the name when it adds something', () => {
  assert.equal(keyLabel({ attributes: { starting_key: 'C', name: 'C' } }), 'C')
  assert.equal(keyLabel({ attributes: { starting_key: 'Bb', name: 'Female' } }), 'Bb · Female')
  assert.equal(keyLabel({ attributes: { starting_key: '', name: 'Default' } }), 'Default')
})

test('songLibrary pages through the library, drops hidden songs and sorts by title', async () => {
  on('GET', /\/songs\?per_page=100&offset=0/, { data: [song('2', 'Room'), song('1', 'Center')], meta: { total_count: 150 } })
  on('GET', /\/songs\?per_page=100&offset=100/, { data: [song('3', 'Hidden one', { hidden: true }), song('4', 'abide')], meta: { total_count: 150 } })
  const lib = await songLibrary()
  assert.deepEqual(lib.map(s => s.title), ['abide', 'Center', 'Room'])
  assert.equal(calls.length, 2)
  await songLibrary()
  assert.equal(calls.length, 2, 'second call comes from the cache')
})

test('recentSongs keeps the latest key and arrangement for each song and counts the rest', async () => {
  on('GET', /\/plans\?filter=past/, { data: [
    { id: '200', attributes: { sort_date: '2026-12-10T19:00:00Z' } },
    { id: '100', attributes: { sort_date: '2026-12-03T19:00:00Z' } },
  ] })
  const songItem = (id, songId, key, arrId, keyId) => ({ id, type: 'Item', attributes: { item_type: 'song', title: 'x', key_name: key },
    relationships: { song: { data: { id: songId } }, arrangement: { data: arrId ? { id: arrId } : null }, key: { data: keyId ? { id: keyId } : null } } })
  on('GET', /\/plans\/200\/items/, { data: [songItem('1', '50', 'D', '7', '72'), { id: '2', attributes: { item_type: 'header', title: 'Worship' } }],
    included: [song('50', 'Firm Foundation'), { id: '7', type: 'Arrangement', attributes: { name: 'Cody Carnes' } }] })
  on('GET', /\/plans\/100\/items/, { data: [songItem('3', '50', 'C', '7', '71'), songItem('4', '60', 'G', null, null)],
    included: [song('50', 'Firm Foundation'), song('60', 'Room')] })
  const recent = await recentSongs()
  assert.deepEqual(recent.map(s => [s.title, s.key, s.keyId, s.arrangement, s.times]),
    [['Firm Foundation', 'D', '72', 'Cody Carnes', 2], ['Room', 'G', null, null, 1]])
  assert.equal(recent[0].date, '2026-12-10T19:00:00Z')
})

test('songChoices lists live arrangements with their keys and what YA used last', async () => {
  on('GET', /\/songs\/50$/, SONG)
  on('GET', /\/songs\/50\/arrangements/, ARRS)
  on('GET', /\/plans\?filter=past/, { data: [] })
  const out = await songChoices('50')
  assert.equal(out.song.title, 'Firm Foundation')
  assert.deepEqual(out.arrangements, [{ id: '7', name: 'Cody Carnes', length: 290, keys: [{ id: '71', name: 'C' }, { id: '72', name: 'Bb · Female' }] }])
  assert.equal(out.last, null)
  await assert.rejects(songChoices('abc'), /bad song/)
})

test('addSong adds the song with its title, arrangement, key and length below the chosen item', async () => {
  on('GET', /\/songs\/50$/, SONG)
  on('GET', /\/songs\/50\/arrangements/, ARRS)
  on('GET', /\/plans\/1\/items\/9$/, { data: { id: '9', attributes: { sequence: 4, service_position: 'during' } } })
  on('POST', /\/plans\/1\/items$/, { data: { id: '33' } })
  const out = await addSong('1', { songId: '50', arrangementId: '7', keyId: '72' }, '9')
  assert.deepEqual(out, { id: '33', title: 'Firm Foundation' })
  assert.equal(writes().length, 1)
  assert.deepEqual(writes()[0].body.data.attributes, {
    title: 'Firm Foundation', song_id: '50', length: 290, arrangement_id: '7', key_id: '72', sequence: 5, service_position: 'during',
  })
})

test('addSong at the end with no arrangement sends just the song', async () => {
  on('GET', /\/songs\/50$/, SONG)
  on('POST', /\/plans\/1\/items$/, { data: { id: '34' } })
  await addSong('1', { songId: '50' })
  assert.deepEqual(writes()[0].body.data.attributes, { title: 'Firm Foundation', song_id: '50', length: 0 })
})

test('addSong writes nothing when the arrangement or key does not belong to the song', async () => {
  on('GET', /\/songs\/50$/, SONG)
  on('GET', /\/songs\/50\/arrangements/, ARRS)
  await assert.rejects(addSong('1', { songId: '50', arrangementId: '99' }), /bad song/)
  await assert.rejects(addSong('1', { songId: '50', arrangementId: '7', keyId: '99' }), /bad song/)
  await assert.rejects(addSong('1', { songId: '50', keyId: '71' }), /bad song/)
  await assert.rejects(addSong('1', { songId: 'x' }), /bad song/)
  assert.equal(writes().length, 0)
})

test('addSong refuses a hidden song and a missing item to go after', async () => {
  on('GET', /\/songs\/51$/, { data: song('51', 'Old', { hidden: true }) })
  await assert.rejects(addSong('1', { songId: '51' }), /bad song/)
  on('GET', /\/songs\/50$/, SONG)
  await assert.rejects(addSong('1', { songId: '50' }, '404'), /changed/)
  assert.equal(writes().length, 0)
})

// The Add song sheet's own choices (src/components/songPick.js).
import { placesFor, searchSongs } from '../src/components/songPick.js'

const ORDER = [
  { id: '1', type: 'item', title: 'Welcome' },
  { id: '2', type: 'song', title: 'Firm Foundation' },
  { id: '3', type: 'song', title: 'Room' },
  { id: '4', type: 'item', title: 'Message' },
]

test('placesFor offers after each song and the end, and picks after the last song', () => {
  const { places, initial } = placesFor(ORDER)
  assert.deepEqual(places.map(p => [p.afterId, p.label]),
    [['2', 'After Firm Foundation'], ['3', 'After Room'], ['4', 'At the end']])
  assert.equal(initial, '3')
})

test('placesFor picks the item the sheet was opened from', () => {
  const { places, initial } = placesFor(ORDER, '1')
  assert.equal(places[0].label, 'After Welcome')
  assert.equal(initial, '1')
  assert.deepEqual(placesFor([]), { places: [{ afterId: null, label: 'At the end' }], initial: null })
  assert.equal(placesFor(ORDER.slice(0, 3)).places.at(-1).label, 'After Room (the end)')
})

test('searchSongs puts YA songs first, then titles that start with it, and ignores punctuation', () => {
  const recent = [{ id: '9', title: "FATHER'S HOUSE", author: 'Elevation Rhythm', key: 'D' }]
  const library = [
    { id: '9', title: "FATHER'S HOUSE", author: 'Elevation Rhythm' },
    { id: '5', title: 'In My Fathers House', author: 'Someone' },
    { id: '6', title: 'Fathers House', author: 'Cory Asbury' },
    { id: '7', title: 'Room', author: 'Someone' },
  ]
  assert.deepEqual(searchSongs('fathers house', recent, library).map(s => s.id), ['9', '6', '5'])
  assert.deepEqual(searchSongs('cory', recent, library).map(s => s.id), ['6'])
  assert.deepEqual(searchSongs('  ', recent, library), [])
})
