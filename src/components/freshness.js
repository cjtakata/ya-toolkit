// Helpers for the app's background refresh (useAutoRefresh.js) and the
// "Updated …" line at the top of each page (UpdatedLine.jsx). Plain functions,
// so tests/freshness.test.js can check them.

// Swap in new data without touching what didn't change: anything equal to
// what's on screen keeps its old object, so React leaves those rows alone and
// nothing flickers. Returns `prev` itself when nothing changed at all.
// Lists are matched by cardId, memberId or id (else by position).
const keyOf = x => (x && typeof x === 'object' ? (x.cardId ?? x.memberId ?? x.id ?? null) : null)
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b)

export function keepSame(prev, next) {
  if (prev === next) return prev
  if (Array.isArray(prev) && Array.isArray(next)) {
    const byKey = new Map()
    for (const x of prev) { const k = keyOf(x); if (k != null) byKey.set(String(k), x) }
    let changed = prev.length !== next.length
    const out = next.map((x, i) => {
      const k = keyOf(x)
      const old = k != null ? byKey.get(String(k)) : prev[i]
      if (old !== undefined && same(old, x)) {
        if (prev[i] !== old) changed = true      // same item, new place in the list
        return old
      }
      changed = true
      return x
    })
    return changed ? out : prev
  }
  return same(prev, next) ? prev : next
}

// "Updated just now" · "Updated 4 min ago" · "Updated at 3:42 PM" · "Updated Dec 10"
export function updatedLabel(at, now = Date.now()) {
  if (!at) return ''
  const secs = Math.max(0, (now - at) / 1000)
  if (secs < 45) return 'Updated just now'
  const mins = Math.max(1, Math.round(secs / 60))
  if (mins < 60) return `Updated ${mins} min ago`
  const d = new Date(at), n = new Date(now)
  if (d.toDateString() === n.toDateString())
    return `Updated at ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
  return `Updated ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
}

// Whether a background refresh is due: never before the first load (that's the
// page's own job), and not more often than `gap` since the last load or try.
export function isDue({ updatedAt, triedAt = 0, gap, now = Date.now() }) {
  if (!updatedAt) return false
  return now - Math.max(updatedAt, triedAt) >= gap
}
