// Planning Center songs, for adding a song to a service order from the Toolkit.
//
//   songLibrary() → [{ id, title, author }] every song in the library (hidden
//     ones left out), by title
//   recentSongs() → [{ id, title, author, key, keyId, arrangement, arrangementId,
//     date, times }] songs sung at YA lately, most recent first (from the last
//     few past YA plans), each with the key and arrangement YA used last
//   songChoices(songId) → { song, arrangements: [{ id, name, length, keys }], last }
//     one song's arrangements and keys, and what YA used last time
//   addSong(planId, { songId, arrangementId, keyId }, afterId) → adds a song item
//     (below afterId, or at the end), with that arrangement and key
//
// The one write is a new song item in a YA plan: its title (the song's title,
// since Services doesn't copy it), song, arrangement, key and length (the
// arrangement's). Plans come from the one service type in ministry.config.js.
import { pcoFetch } from './pco.js'
import { MINISTRY } from '../../ministry.config.js'

const base = () => `/services/v2/service_types/${MINISTRY.pco.services.serviceType}`
const LIBRARY_MS = 30 * 60_000   // the song library changes rarely
const RECENT_MS = 10 * 60_000
const RECENT_PLANS = 10          // how many past YA plans count as "lately"
const PAGE = 100

let _library = null              // { at, data }
let _recent = null               // { at, data }
export function forgetSongs() { _library = null; _recent = null }   // tests

const isId = v => /^\d+$/.test(String(v ?? ''))

// A few at a time, so a long library doesn't hit Planning Center's rate limit.
async function eachLimited(list, n, fn) {
  const out = new Array(list.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (next < list.length) { const i = next++; out[i] = await fn(list[i], i) }
  }))
  return out
}

const shapeSong = s => ({ id: String(s.id), title: (s.attributes.title || '').trim(), author: (s.attributes.author || '').trim() })

export async function songLibrary(fresh = false) {
  if (_library && !fresh && Date.now() - _library.at < LIBRARY_MS) return _library.data
  // The first page says how many there are; the rest load a few at a time.
  const path = offset => `/services/v2/songs?per_page=${PAGE}&offset=${offset}&order=title`
  const first = await pcoFetch(path(0))
  const total = Number(first.meta?.total_count || 0)
  const offsets = []
  for (let o = PAGE; o < total; o += PAGE) offsets.push(o)
  const rest = await eachLimited(offsets, 4, o => pcoFetch(path(o)))
  const seen = new Set()
  const data = [first, ...rest].flatMap(p => p.data || [])
    .filter(s => !s.attributes.hidden && !seen.has(s.id) && seen.add(s.id))
    .map(shapeSong)
    .filter(s => s.title)
    .sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }))
  _library = { at: Date.now(), data }
  return data
}

// The label for one arrangement key: its starting key, and its name when that
// says something more (like "Female").
export const keyLabel = k => {
  const start = (k?.attributes?.starting_key || '').trim()
  const name = (k?.attributes?.name || '').trim()
  if (!start) return name
  return name && name.toLowerCase() !== start.toLowerCase() ? `${start} · ${name}` : start
}

export async function recentSongs(fresh = false) {
  if (_recent && !fresh && Date.now() - _recent.at < RECENT_MS) return _recent.data
  const plans = (await pcoFetch(`${base()}/plans?filter=past&order=-sort_date&per_page=${RECENT_PLANS}`)).data || []
  const pages = await eachLimited(plans, 4, p =>
    pcoFetch(`${base()}/plans/${p.id}/items?per_page=100&include=song,arrangement`).catch(() => ({ data: [] })))
  const bySong = new Map()
  plans.forEach((p, i) => {
    const { data = [], included = [] } = pages[i] || {}
    for (const it of data) {
      if (it.attributes.item_type !== 'song') continue
      const songId = it.relationships?.song?.data?.id
      if (!songId) continue
      const had = bySong.get(String(songId))
      if (had) { had.times++; continue }   // plans run newest first, so the first one seen is the latest
      const song = included.find(x => x.type === 'Song' && x.id === songId)
      const arrId = it.relationships?.arrangement?.data?.id || null
      const arr = arrId && included.find(x => x.type === 'Arrangement' && x.id === arrId)
      bySong.set(String(songId), {
        id: String(songId),
        title: (song?.attributes?.title || it.attributes.title || '').trim(),
        author: (song?.attributes?.author || '').trim(),
        key: it.attributes.key_name || null,
        keyId: it.relationships?.key?.data?.id ? String(it.relationships.key.data.id) : null,
        arrangement: arr?.attributes?.name || null,
        arrangementId: arrId ? String(arrId) : null,
        date: p.attributes.sort_date || p.attributes.dates || null,
        times: 1,
      })
    }
  })
  const data = [...bySong.values()].filter(s => s.title)
  _recent = { at: Date.now(), data }
  return data
}

export async function songChoices(songId) {
  if (!isId(songId)) throw new Error('bad song')
  const [{ data: song }, arrs, recent] = await Promise.all([
    pcoFetch(`/services/v2/songs/${songId}`),
    pcoFetch(`/services/v2/songs/${songId}/arrangements?per_page=100&include=keys`),
    recentSongs().catch(() => []),
  ])
  if (!song || song.attributes.hidden) throw new Error('bad song')
  const included = arrs.included || []
  const arrangements = (arrs.data || [])
    .filter(a => !a.attributes.archived_at)
    .map(a => {
      const keyIds = new Set((a.relationships?.keys?.data || []).map(k => k.id))
      return {
        id: String(a.id),
        name: (a.attributes.name || '').trim() || 'Default',
        length: Number(a.attributes.length || 0),
        keys: included.filter(x => x.type === 'Key' && keyIds.has(x.id))
          .map(k => ({ id: String(k.id), name: keyLabel(k) }))
          .filter(k => k.name),
      }
    })
  const last = recent.find(r => r.id === String(songId)) || null
  return {
    song: shapeSong(song),
    arrangements,
    last: last && { arrangementId: last.arrangementId, keyId: last.keyId, key: last.key, date: last.date },
  }
}

export async function addSong(planId, choice = {}, afterId = null) {
  const { songId, arrangementId = null, keyId = null } = choice || {}
  if (!isId(planId) || (afterId != null && !isId(afterId))) throw new Error('bad item')
  if (!isId(songId) || (arrangementId != null && !isId(arrangementId)) || (keyId != null && !isId(keyId))) throw new Error('bad song')
  if (keyId != null && arrangementId == null) throw new Error('bad song')

  // Check the song, arrangement and key go together before anything is written.
  const { data: song } = await pcoFetch(`/services/v2/songs/${songId}`)
  if (!song || song.attributes.hidden) throw new Error('bad song')
  const attributes = { title: (song.attributes.title || '').trim().slice(0, 200), song_id: String(songId), length: 0 }
  if (!attributes.title) throw new Error('bad song')
  if (arrangementId != null) {
    const arrs = await pcoFetch(`/services/v2/songs/${songId}/arrangements?per_page=100&include=keys`)
    const arr = (arrs.data || []).find(a => String(a.id) === String(arrangementId))
    if (!arr) throw new Error('bad song')
    attributes.arrangement_id = String(arrangementId)
    attributes.length = Math.max(0, Math.round(Number(arr.attributes.length || 0)))
    if (keyId != null) {
      const keys = (arr.relationships?.keys?.data || []).map(k => String(k.id))
      if (!keys.includes(String(keyId))) throw new Error('bad song')
      attributes.key_id = String(keyId)
    }
  }
  if (afterId != null) {
    let after
    try { ({ data: after } = await pcoFetch(`${base()}/plans/${planId}/items/${afterId}`)) } catch (e) {
      if (/^PCO 404/.test(e.message)) throw new Error('changed')
      throw e
    }
    if (!after) throw new Error('changed')
    attributes.sequence = Number(after.attributes.sequence) + 1
    attributes.service_position = after.attributes.service_position || 'during'
  }
  const { data } = await pcoFetch(`${base()}/plans/${planId}/items`, {
    method: 'POST', body: JSON.stringify({ data: { type: 'Item', attributes } }),
  })
  return { id: String(data.id), title: attributes.title }
}
