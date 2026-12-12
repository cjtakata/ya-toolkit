// Kept apart from useDragOrder.js (no React) so tests can import it.

// Where to put `id` given the ids (in screen order, without it) that end up
// above it: right after the last one with a Planning Center id, or first.
export function placeAfter(order, id, aboveIds) {
  const rest = order.filter(x => x !== id)
  const last = [...aboveIds].reverse().find(Boolean)
  const at = last ? rest.indexOf(last) + 1 : 0
  if (last && at === 0) return null
  return [...rest.slice(0, at), id, ...rest.slice(at)]
}
