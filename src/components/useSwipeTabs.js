import { useEffect, useRef } from 'react'

// Swipe left/right to move between the top-bar tabs (Home ⇄ People), in the
// same order as the switcher. Both pages sit side by side in a track
// (.tab-pager > .tab-track > .tab-view…), so the next page is already drawn as
// it slides in, and the switcher's pill ([data-tab-thumb]) follows the finger.
// Usage: const ref = useSwipeTabs({ tabs, tab, onSwipe })
//        <div className="tab-pager" ref={ref}><div className="tab-track">…</div></div>
// onSwipe(nextTab) is called once a swipe commits. The track's resting
// position comes from React (trackStyle/thumbStyle below); this hook only
// moves it while a finger is down and hands it back on release.
//
// It only claims a gesture once it's clearly sideways, so vertical scrolling,
// pull-to-refresh and taps work as before. Gestures that start on a text field,
// inside anything that scrolls sideways, on [data-no-swipe], or right at the
// screen's edge (Safari's own back swipe) are left alone.
const LOCK   = 10      // px of movement before deciding sideways vs. up/down
const RATIO  = 1.2     // sideways must beat vertical by this much
const COMMIT = 0.3     // fraction of the width that switches tabs on release…
const FLICK  = 0.35    // …or a quick flick, in px/ms
const EDGE   = 20      // px at each screen edge reserved for the browser

export const trackStyle = i => ({ transform: `translateX(${-i * 100}%)` })
export const thumbStyle = (i, n) => ({ width: `calc((100% - 4px) / ${n})`, transform: `translateX(${i * 100}%)` })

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

    const parts = () => ({
      track: root.querySelector(':scope > .tab-track'),
      thumb: document.querySelector('[data-tab-thumb]'),
    })
    // pos is a tab index, fractional while dragging.
    function place(p, pos, animate) {
      const n = live.current.tabs.length
      const t = animate ? '' : 'none'
      if (p.track) { p.track.style.transition = t; p.track.style.transform = `translateX(${-pos * 100}%)` }
      if (p.thumb) {
        p.thumb.style.transition = t
        p.thumb.style.transform = `translateX(${Math.max(0, Math.min(n - 1, pos)) * 100}%)`
      }
    }

    function start(e) {
      g = null
      if (e.touches.length !== 1) return
      const t = e.touches[0]
      if (t.clientX < EDGE || t.clientX > window.innerWidth - EDGE) return
      if (!e.target.closest?.('.tab-view') || blocksSwipe(e.target, root)) return
      const now = performance.now()
      g = { x: t.clientX, y: t.clientY, dir: null, dx: 0, lastX: t.clientX, lastT: now, v: 0 }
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
        g.p = parts()
        g.width = root.clientWidth || window.innerWidth
        // Start from the finger, not from where the lock happened, so the page doesn't jump.
        g.x = t.clientX
      }
      if (e.cancelable) e.preventDefault()      // we're swiping, not scrolling
      const now = performance.now()
      const dt = now - g.lastT
      if (dt > 0) g.v = 0.7 * ((t.clientX - g.lastX) / dt) + 0.3 * g.v   // smoothed px/ms
      g.lastX = t.clientX; g.lastT = now
      g.dx = t.clientX - g.x

      const { tabs, tab } = live.current
      const i = tabs.indexOf(tab)
      let frac = -g.dx / g.width
      const target = i + frac
      if (target < 0 || target > tabs.length - 1) frac *= 0.3   // resist past the first/last tab
      place(g.p, i + frac, false)
    }

    function end() {
      if (!g) return
      const s = g; g = null
      if (s.dir !== 'x') return
      swallowClickUntil = performance.now() + 400
      const { tabs, tab, onSwipe } = live.current
      const i = tabs.indexOf(tab)
      // A flick goes the way it was flung; otherwise go where most of the page is.
      const stale = performance.now() - s.lastT > 80
      const v = stale ? 0 : s.v
      let next = i
      if (Math.abs(v) > FLICK) next = v < 0 ? i + 1 : i - 1
      else if (Math.abs(s.dx) > s.width * COMMIT) next = s.dx < 0 ? i + 1 : i - 1
      next = Math.max(0, Math.min(tabs.length - 1, next))
      place(s.p, next, true)                     // ease from here to the resting spot
      if (next !== i) onSwipe(tabs[next])
    }

    function cancel() {
      if (g?.dir === 'x') {
        const { tabs, tab } = live.current
        place(g.p, tabs.indexOf(tab), true)
      }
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
