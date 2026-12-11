// iPhone Safari (and the home-screen app) has its own swipe from the screen's
// left or right edge that steps back or forward through browser history. It
// sat on top of the Toolkit's own swipes (useSwipeTabs, useSwipeBack) and
// replayed old screens, so it's turned off here: a touch that starts within
// EDGE px of either side has its default cancelled, which is what stops
// WebKit's edge gesture (Safari 13.4+). touchmove still arrives, so the
// Toolkit's own swipes work from the edge like anywhere else.
// Cancelling the touch also cancels the browser's own tap and scroll for it,
// so this puts both back by hand: a quick touch that barely moves is sent on
// as a click, and an up/down drag scrolls the nearest scroller 1:1 (without
// the flick momentum). Text fields are left alone.
export const EDGE = 20   // px at each side
const TAP_MOVE = 10      // px a tap may wander
const TAP_MS   = 500

function scrollerOf(el) {
  for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
    if (n.scrollHeight > n.clientHeight + 1) {
      const oy = getComputedStyle(n).overflowY
      if (oy === 'auto' || oy === 'scroll') return n
    }
  }
  return document.scrollingElement
}

export function blockEdgeSwipe() {
  if (typeof window === 'undefined' || !('ontouchstart' in window)) return () => {}
  let g = null

  function start(e) {
    g = null
    if (e.touches.length !== 1) return
    const t = e.touches[0]
    if (t.clientX > EDGE && t.clientX < window.innerWidth - EDGE) return
    if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return
    e.preventDefault()
    g = { target: e.target, x: t.clientX, y: t.clientY, lastY: t.clientY, at: e.timeStamp, moved: false, dir: null }
  }

  function move(e) {
    if (!g || e.touches.length !== 1) { g = null; return }
    const t = e.touches[0]
    const dx = t.clientX - g.x, dy = t.clientY - g.y
    if (Math.abs(dx) > TAP_MOVE || Math.abs(dy) > TAP_MOVE) g.moved = true
    if (!g.dir && g.moved) g.dir = Math.abs(dy) > Math.abs(dx) ? 'y' : 'x'
    // Sideways is the Toolkit's own swipe (it hears this touchmove too).
    // Up/down: scroll by hand, since the browser won't for this touch, unless
    // a sheet drag or pull-to-refresh already has it (they cancel the move).
    if (g.dir === 'y' && !e.defaultPrevented) {
      const s = g.scroller || (g.scroller = scrollerOf(g.target))
      if (s) s.scrollTop -= t.clientY - g.lastY
    }
    g.lastY = t.clientY
  }

  function end(e) {
    const s = g; g = null
    if (!s || s.moved || e.timeStamp - s.at > TAP_MS) return
    const t = e.changedTouches?.[0]
    s.target.dispatchEvent(new MouseEvent('click', {
      bubbles: true, cancelable: true, view: window,
      clientX: t ? t.clientX : s.x, clientY: t ? t.clientY : s.y,
    }))
  }

  function cancel() { g = null }

  const active = { passive: false }   // must not be passive, or preventDefault is ignored
  const passive = { passive: true }
  document.addEventListener('touchstart', start, active)
  document.addEventListener('touchmove', move, passive)
  document.addEventListener('touchend', end, passive)
  document.addEventListener('touchcancel', cancel, passive)
  return () => {
    document.removeEventListener('touchstart', start, active)
    document.removeEventListener('touchmove', move, passive)
    document.removeEventListener('touchend', end, passive)
    document.removeEventListener('touchcancel', cancel, passive)
  }
}
