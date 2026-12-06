// The tab bar's search: find people by name or phone number.
// Name: every word typed must start a word of the name ("ja mo" finds
// Jade Morales), or the whole query must appear somewhere in it.
// Phone: 3+ digits typed match anywhere in the person's phone number, whatever
// its punctuation. Best first: names that start with the query, then names
// with a word that does, then the rest; archived people last; A–Z within each.

const digitsOf = s => String(s || '').replace(/\D/g, '')

export function findPeople(people, query, { archived = 'Archived', limit = 50 } = {}) {
  const q = String(query || '').trim().toLowerCase()
  if (!q) return []
  const words = q.split(/\s+/).filter(Boolean)
  const qDigits = digitsOf(q)
  const byPhone = qDigits.length >= 3 && /^[\d\s()+.-]+$/.test(q)

  const scored = []
  for (const p of people) {
    const name = (p.name || '').toLowerCase()
    const parts = name.split(/\s+/)
    let rank = -1
    if (name.startsWith(q)) rank = 0
    else if (words.every(w => parts.some(part => part.startsWith(w)))) rank = 1
    else if (name.includes(q)) rank = 2
    else if (byPhone && digitsOf(p.phone).includes(qDigits)) rank = 1
    if (rank < 0) continue
    if (p.status === archived) rank += 10
    scored.push({ p, rank })
  }
  scored.sort((a, b) => a.rank - b.rank || (a.p.name || '').localeCompare(b.p.name || ''))
  return scored.slice(0, limit).map(s => s.p)
}

// Recently opened people, newest first, kept on this device.
const RECENT_KEY = 'ya_recent_people'
export function readRecent() {
  try { const v = JSON.parse(localStorage.getItem(RECENT_KEY)); return Array.isArray(v) ? v.map(String) : [] } catch { return [] }
}
export function pushRecent(list, id, max = 8) {
  const key = String(id)
  const next = [key, ...list.filter(x => x !== key)].slice(0, max)
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)) } catch { /* private mode */ }
  return next
}
