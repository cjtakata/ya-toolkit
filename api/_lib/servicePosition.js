// Before, during or after the service (Planning Center's service_position)
// for items that were just moved.
//
// Planning Center keeps an item's service_position apart from its place in
// the order, and its item_reorder call changes only the order. So an item
// dragged from the bottom of the plan up into the service keeps "post", and
// the Toolkit shows no time for it (buildSections times "during" items only).
//
//   positionChanges(oldOrder, newIds) → [{ id, position }]
//
// oldOrder is every item in Planning Center's order before the move:
// [{ id, type, position }], headers included. newIds is every id in the new
// order. Only items that moved can change, and only when their marking no
// longer fits between the items around them: a moved item keeps its own
// marking if it lies between the item above's and the item below's, and
// otherwise takes the nearer one. Headers are skipped on both counts,
// because their marking says nothing (a plan's "PRE-SERVICE" heading is
// often marked during).
const RANK = { pre: 0, during: 1, post: 2 }
const NAME = ['pre', 'during', 'post']

// The ids that moved: everything outside the longest run of ids that kept
// their order (a single drag moves one item; Undo moves it back).
export function movedIds(oldIds, newIds) {
  const at = new Map(oldIds.map((id, i) => [String(id), i]))
  const seq = newIds.map(id => at.get(String(id)))
  // Longest increasing subsequence, keeping links to rebuild it.
  const tails = [], tailAt = [], prev = new Array(seq.length).fill(-1)
  seq.forEach((v, i) => {
    let lo = 0, hi = tails.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] < v) lo = mid + 1; else hi = mid }
    tails[lo] = v; tailAt[lo] = i
    prev[i] = lo > 0 ? tailAt[lo - 1] : -1
  })
  const kept = new Set()
  for (let i = tails.length ? tailAt[tails.length - 1] : -1; i >= 0; i = prev[i]) kept.add(i)
  return new Set(newIds.map(String).filter((_, i) => !kept.has(i)))
}

export function positionChanges(oldOrder, newIds) {
  const byId = new Map(oldOrder.map(o => [String(o.id), o]))
  const ids = newIds.map(String)
  const moved = movedIds(oldOrder.map(o => String(o.id)), ids)
  if (!moved.size) return []
  const pos = new Map(ids.map(id => [id, byId.get(id)?.position]))
  const isItem = id => byId.get(id) && byId.get(id).type !== 'header' && RANK[pos.get(id)] != null
  const changes = []
  ids.forEach((id, i) => {
    if (!moved.has(id) || !isItem(id)) return
    // The nearest item above (already settled), and the nearest item below
    // that stayed put (a moved one below hasn't been settled yet).
    let lo = RANK.pre, hi = RANK.post
    for (let j = i - 1; j >= 0; j--) if (isItem(ids[j])) { lo = RANK[pos.get(ids[j])]; break }
    for (let j = i + 1; j < ids.length; j++) if (isItem(ids[j]) && !moved.has(ids[j])) { hi = RANK[pos.get(ids[j])]; break }
    if (hi < lo) hi = lo            // the plan was already out of order around it
    const own = RANK[pos.get(id)]
    const fit = Math.min(Math.max(own, lo), hi)
    if (fit !== own) { pos.set(id, NAME[fit]); changes.push({ id, position: NAME[fit] }) }
  })
  return changes
}
