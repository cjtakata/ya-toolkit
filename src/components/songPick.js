// The Add song sheet's choices (ServiceSongSheet.jsx), kept apart so tests can run them.

// Lowercase, no accents or punctuation: "Father's House" finds "FATHER'S HOUSE".
export const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/['’]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
export const sameSong = (a, b) => norm(a) === norm(b)
export const MAX_RESULTS = 50

// Where the song can go: after each song already in the order, after the item
// the sheet was opened from, or at the end.
export function placesFor(items = [], fromId = null) {
  const last = items[items.length - 1]
  const out = []
  for (const it of items) {
    if (it.type === 'song' || it.id === fromId) out.push({ afterId: it.id, label: `After ${it.title || 'this item'}` })
  }
  if (!last || !out.some(p => p.afterId === last.id)) out.push({ afterId: last?.id || null, label: 'At the end' })
  else out[out.length - 1] = { ...out[out.length - 1], label: `${out[out.length - 1].label} (the end)` }
  const songs = out.filter(p => items.find(it => it.id === p.afterId)?.type === 'song')
  const pick = fromId != null ? out.find(p => p.afterId === fromId) : songs[songs.length - 1]
  return { places: out, initial: (pick || out[out.length - 1]).afterId }
}

export function searchSongs(query, recent = [], library = []) {
  const words = norm(query).split(' ').filter(Boolean)
  if (!words.length) return []
  const hit = s => { const hay = norm(`${s.title} ${s.author}`); return words.every(w => hay.includes(w)) }
  const q = norm(query)
  const ya = recent.filter(hit)
  const seen = new Set(ya.map(s => s.id))
  const rest = library.filter(s => !seen.has(s.id) && hit(s))
  const starts = rest.filter(s => norm(s.title).startsWith(q))
  const others = rest.filter(s => !norm(s.title).startsWith(q))
  return [...ya, ...starts, ...others].slice(0, MAX_RESULTS)
}
