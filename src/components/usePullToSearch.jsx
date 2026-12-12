import { useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'

// Pull down at the top of a scrolling page to open search, in one motion
// (the app is pinned to the screen, so the browser's own pull never fires).
// Refreshing doesn't need a pull: the app keeps itself up to date
// (useAutoRefresh.js), and the "Updated …" line at the top refreshes on a tap.
// Usage: const { ref, indicator } = usePullToSearch(onSearch)
//        <div ref={ref} className="…scroll…">{indicator}…</div>
// The indicator may also sit outside the scroller, above a fixed page header
// (People does this), so the prompt shows at the very top of the page.
// onSearch runs inside the touchend handler, so it may focus an input and
// iOS will open the keyboard.
const TRIGGER = 64      // px of (damped) pull needed to open search
const MAX     = 96

export default function usePullToSearch(onSearch) {
  const ref = useRef(null)
  const [pull, setPull] = useState(0)
  const st = useRef({ startY: null, pull: 0 })
  const cb = useRef(onSearch)
  cb.current = onSearch

  useEffect(() => {
    const el = ref.current
    if (!el || !onSearch) return
    const s = st.current

    function start(e) {
      if (el.scrollTop > 0 || e.touches.length !== 1) { s.startY = null; return }
      s.startY = e.touches[0].clientY
      s.startX = e.touches[0].clientX
    }
    function move(e) {
      if (s.startY == null) return
      if (e.defaultPrevented) { s.startY = null; return }   // someone else has this touch (dragging an item)
      const dy = e.touches[0].clientY - s.startY
      if (dy <= 0 || el.scrollTop > 0) { if (s.pull) { s.pull = 0; setPull(0) } return }
      // A sideways drag is a swipe between tabs (useSwipeTabs), not a pull.
      const dx = Math.abs(e.touches[0].clientX - s.startX)
      if (!s.pull && dx >= dy) { if (dx >= 10) s.startY = null; return }
      e.preventDefault()                         // we're pulling, not scrolling
      s.pull = Math.min(MAX, dy * 0.5)
      setPull(s.pull)
    }
    function end() {
      if (s.startY == null) return
      s.startY = null
      const go = s.pull >= TRIGGER
      s.pull = 0; setPull(0)
      if (go) cb.current?.()        // synchronously, while still in the touch gesture
    }
    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    return () => {
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
    }
  }, [!!onSearch])

  const dragging = st.current.startY != null
  const ready = pull >= TRIGGER
  const indicator = onSearch ? (
    <div className={`ptr${ready ? ' ptr-ready' : ''}`}
      style={{ height: pull, transition: dragging ? 'none' : undefined }} aria-hidden="true">
      <div className="ptr-inner" style={{ opacity: Math.min(1, pull / TRIGGER) }}>
        <div className="ptr-row">
          <Search size={16} strokeWidth={ready ? 2.6 : 2.2} />
          <span>{ready ? 'Release to search' : 'Pull to search'}</span>
        </div>
      </div>
    </div>
  ) : null

  return { ref, indicator }
}
