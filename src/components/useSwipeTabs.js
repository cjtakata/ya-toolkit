import { useEffect, useRef } from 'react'

// Swipe left/right on the body of the app to move between the top-bar tabs
// (Home ⇄ People), in the same order as the switcher.
// Usage: const ref = useSwipeTabs({ tabs, tab, onSwipe })
//        <div ref={ref}> <div className="tab-view">…</div> … </div>
// onSwipe(nextTab, 'next' | 'prev') is called once a swipe commits.
//
// It only claims a gesture once it's clearly sideways, so vertical scrolling,
// pull-to-refresh and taps work as before. Gestures that start on a text field,
// inside anything that scrolls sideways, on [data-no-swipe], or right at the
// screen's edge (Safari's own back swipe) are left alone.
const LOCK   = 10      // px of movement before deciding sideways vs. up/down
const RATIO  = 1.2     // sideways must beat vertical by this much
const COMMIT = 0.22    // fraction of the width that switches tabs on release…
const FLICK  = 0.45    // …or a quick flick, in px/ms
const EDGE   = 20      // px at each screen edge reserved for the browser

function blocksSwipe(target, root) {
  for (let n = target; n && n !== root; n = n.parentElement) {
    if (n.matches?.('input, textarea, select, [contenteditable="true"], [data-no-swipe]')) return true
    if (n.scrollWidth > n.clientWidth + 1) {
      const ox = getComputedStyle(n).overflowX
      if (ox === 'auto' || ox === 'scroll') return true
    }
  }
  return false
}

export default function useSwipeTabs({ tabs, tab, onSwipe, enabled = true }) {
  const ref  = useRef(null)
  const live = useRef(null)
  live.current = { tabs, tab, onSwipe }

  useEffect(() => {
    const root = ref.current
    if (!root || !enabled) return
    let g = null                 // the gesture in progress
    let swallowClickUntil = 0

    const activeView = () => root.querySelector(':scope > .tab-view:not(.tab-hidden)')
    function settle(el, animate) {
      if (!el) return
      el.style.transition = animate ? 'transform .2s cubic-bezier(.4,0,.2,1)' : ''
      el.style.transform = ''
      if (animate) el.addEventListener('transitionend', () => { el.style.transition = '' }, { once: true })
    }

    function start(e) {
      g = null
      if (e.touches.length !== 1) return
      const t = e.touches[0]
      if (t.clientX < EDGE || t.clientX > window.innerWidth - EDGE) return
      if (!e.target.closest?.('.tab-view') || blocksSwipe(e.target, root)) return
      g = { x: t.clientX, y: t.clientY, t0: performance.now(), dir: null, dx: 0, el: activeView() }
    }

    function move(e) {
      if (!g) return
      if (e.touches.length !== 1) { cancel(); return }
      const t = e.touches[0]
      const dx = t.clientX - g.x, dy = t.clientY - g.y
      if (!g.dir) {
        if (Math.abs(dx) < LOCK && Math.abs(dy) < LOCK) return
        // Up/down, or pull-to-refresh already has it: let it go.
        if (e.defaultPrevented || Math.abs(dx) < Math.abs(dy) * RATIO) { g = null; return }
        g.dir = 'x'
      }
      if (e.cancelable) e.preventDefault()      // we're swiping, not scrolling
      g.dx = dx
      const { tabs, tab } = live.current
      const i = tabs.indexOf(tab)
      const canGo = dx < 0 ? i < tabs.length - 1 : i > 0
      const shown = canGo ? dx : dx * 0.25       // resist at the first/last tab
      if (g.el) { g.el.style.transition = 'none'; g.el.style.transform = `translateX(${shown}px)` }
    }

    function end() {
      if (!g) return
      const s = g; g = null
      if (s.dir !== 'x') return
      swallowClickUntil = performance.now() + 400
      const { tabs, tab, onSwipe } = live.current
      const i = tabs.indexOf(tab)
      const next = s.dx < 0 ? i + 1 : i - 1
      const width = root.clientWidth || window.innerWidth
      const far  = Math.abs(s.dx) > width * COMMIT
      const fast = Math.abs(s.dx) > 30 && Math.abs(s.dx) / Math.max(1, performance.now() - s.t0) > FLICK
      if ((far || fast) && next >= 0 && next < tabs.length) {
        settle(s.el, false)
        onSwipe(tabs[next], s.dx < 0 ? 'next' : 'prev')
      } else {
        settle(s.el, true)
      }
    }

    function cancel() {
      if (g?.dir === 'x') settle(g.el, true)
      g = null
    }

    // A swipe that ends over a card shouldn't also open it.
    function click(e) {
      if (performance.now() < swallowClickUntil) { e.preventDefault(); e.stopPropagation() }
    }

    root.addEventListener('touchstart', start, { passive: true })
    root.addEventListener('touchmove', move, { passive: false })
    root.addEventListener('touchend', end)
    root.addEventListener('touchcancel', cancel)
    root.addEventListener('click', click, true)
    return () => {
      root.removeEventListener('touchstart', start)
      root.removeEventListener('touchmove', move)
      root.removeEventListener('touchend', end)
      root.removeEventListener('touchcancel', cancel)
      root.removeEventListener('click', click, true)
    }
  }, [enabled])

  return ref
}
