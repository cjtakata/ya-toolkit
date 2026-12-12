// Helpers for comments on a service (ServiceComments.jsx); no React here, so
// tests can use them. The server side is api/_lib/serviceComments.js.

// Who can be @mentioned in a service's comments:
//   teams on this service (@Band reaches everyone on Band this service who
//   hasn't declined); not for view-only accounts
//   anyone scheduled on this service who hasn't declined
//   every YA leader
// Teams first, then people A–Z. Each target: { type: 'team', teamId, label, sub }
// or { type: 'person', id, label, sub }.
export function commentTargets(plan, leaders = [], { viewOnly = false } = {}) {
  const going = (plan?.team || []).filter(m => m.status !== 'declined')
  const teams = []
  if (!viewOnly) {
    for (const m of going) {
      if (!m.teamId || teams.some(t => t.teamId === String(m.teamId))) continue
      const n = going.filter(x => String(x.teamId) === String(m.teamId) && x.personId).length
      if (n) teams.push({ type: 'team', teamId: String(m.teamId), label: m.team, sub: `${n} on ${m.team} this service` })
    }
  }
  const people = new Map()
  for (const m of going) {
    if (!m.personId || people.has(String(m.personId))) continue
    people.set(String(m.personId), { type: 'person', id: String(m.personId), label: m.name, sub: m.position || m.team || 'On this service' })
  }
  for (const l of leaders) {
    if (!l?.id || people.has(String(l.id))) continue
    people.set(String(l.id), { type: 'person', id: String(l.id), label: l.name, sub: l.crewLabel || 'Leader' })
  }
  return [
    ...teams.sort((a, b) => a.label.localeCompare(b.label)),
    ...[...people.values()].filter(p => p.label).sort((a, b) => a.label.localeCompare(b.label)),
  ]
}

// Only the picks whose "@Label" is still in the text, deduped, as the server takes them.
export function commentMentions(text, picked = []) {
  const seen = new Set()
  return picked.filter(t => {
    const k = t.type === 'team' ? `t:${t.teamId}` : `p:${t.id}`
    if (seen.has(k) || !text.includes(`@${t.label}`)) return false
    seen.add(k)
    return true
  }).map(t => (t.type === 'team' ? { type: 'team', teamId: t.teamId } : { type: 'person', id: t.id }))
}

// Threads, newest first; each comment's replies under it, oldest first.
// itemId: only that order item's threads.
export function threadsOf(comments = [], itemId = null) {
  const top = comments.filter(c => !c.parentId && (!itemId || String(c.itemId) === String(itemId)))
  return top
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    .map(c => ({ ...c, replies: comments.filter(r => r.parentId === c.id).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '')) }))
}

// How many comments (replies included) are about each order item. → { itemId: n }
export function itemCounts(comments = []) {
  const out = {}
  for (const c of comments) if (c.itemId) out[c.itemId] = (out[c.itemId] || 0) + 1
  return out
}

// "Liked by You, Ana and Pat": you first, then first names.
export function likersLine(likes = [], me = '') {
  const names = [...(likes.includes(me) ? ['You'] : []), ...likes.filter(x => x !== me).map(x => x.split(' ')[0])]
  return names.length <= 1 ? (names[0] || '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}
