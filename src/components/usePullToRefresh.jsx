import { useEffect, useRef, useState } from 'react'
import { RefreshCw, Check, Search } from 'lucide-react'

// Drag down at the top of a scrolling list to refresh (the app is pinned to the
// screen, so the browser's own pull-to-refresh never fires).
// Usage: const { ref, indicator } = usePullToRefresh(onRefresh)
//        <div ref={ref} className="…scroll…">{indicator}…</div>
// The indicator may also sit outside the scroller, above a fixed page header
// (People does this), so the prompts show at the very top of the page.
// onRefresh(report) may call report(0–1) as its work completes; the indicator
// shows that as a progress bar, then a short "Up to date" before closing.
// With onSearch, the pull has a second stage: keep pulling past "Release to
// refresh" and it becomes "Release to search", which calls onSearch instead.
// onSearch runs inside the touchend handler, so it may focus an input and
// iOS will open the keyboard.
const TRIGGER = 64      // px of (damped) pull needed to refresh
const SEARCH  = 124     // px of (damped) pull needed to open search instead
const MAX     = 96
const MAX_SEARCH = 150
const HOLD    = 64      // indicator height while refreshing
const DONE_MS = 900     // how long "Up to date" stays before the indicator closes

export default function usePullToRefresh(onRefresh, onSearch) {
  const ref = useRef(null)
  const [pull, setPull]         = useState(0)
  const [phase, setPhase]       = useState('idle')   // idle | refreshing | done | error
  const [progress, setProgress] = useState(0)
  const st = useRef({ startY: null, pull: 0, busy: false })
  const cb = useRef(onRefresh)
  cb.current = onRefresh
  const searchCb = useRef(onSearch)
  searchCb.current = onSearch

  useEffect(() => {
    const el = ref.current
    if (!el || !onRefresh) return
    const s = st.current

    function start(e) {
      if (s.busy || el.scrollTop > 0 || e.touches.length !== 1) { s.startY = null; return }
      s.startY = e.touches[0].clientY
      s.startX = e.touches[0].clientX
    }
    function move(e) {
      if (s.startY == null) return
      const dy = e.touches[0].clientY - s.startY
      if (dy <= 0 || el.scrollTop > 0) { if (s.pull) { s.pull = 0; setPull(0) } return }
      // A sideways drag is a swipe between tabs (useSwipeTabs), not a pull.
      const dx = Math.abs(e.touches[0].clientX - s.startX)
      if (!s.pull && dx >= dy) { if (dx >= 10) s.startY = null; return }
      e.preventDefault()                         // we're pulling, not scrolling
      s.pull = Math.min(searchCb.current ? MAX_SEARCH : MAX, dy * 0.5)
      setPull(s.pull)
    }
    async function end() {
      if (s.startY == null) return
      s.startY = null
      if (s.pull < TRIGGER) { s.pull = 0; setPull(0); return }
      if (s.pull >= SEARCH && searchCb.current) {
        s.pull = 0; setPull(0)
        searchCb.current()          // synchronously, while still in the touch gesture
        return
      }
      s.busy = true
      setPhase('refreshing'); setProgress(0.08); setPull(HOLD)
      let ok = true
      try {
        await cb.current?.(p => setProgress(prev => Math.max(prev, Math.min(1, p))))
      } catch { ok = false }
      setProgress(1)
      setPhase(ok ? 'done' : 'error')
      await new Promise(r => setTimeout(r, DONE_MS))
      s.busy = false; s.pull = 0
      setPull(0); setPhase('idle'); setProgress(0)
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
  }, [!!onRefresh])

  const active   = phase !== 'idle'
  const dragging = st.current.startY != null && !active
  const searchReady = !!onSearch && !active && pull >= SEARCH
  const label =
    searchReady            ? 'Release to search' :
    phase === 'refreshing' ? 'Refreshing…' :
    phase === 'done'       ? 'Up to date' :
    phase === 'error'      ? "Couldn't refresh" :
    pull >= TRIGGER        ? 'Release to refresh' : 'Pull to refresh'

  const indicator = onRefresh ? (
    <div className={`ptr ptr-${phase}${pull >= TRIGGER ? ' ptr-ready' : ''}${searchReady ? ' ptr-search' : ''}`}
      style={{ height: pull, transition: dragging ? 'none' : undefined }}
      role={active ? 'status' : undefined} aria-live="polite" aria-hidden={!active}>
      <div className="ptr-inner" style={active ? undefined : { opacity: Math.min(1, pull / TRIGGER) }}>
        <div className="ptr-row">
          {searchReady
            ? <Search size={16} strokeWidth={2.6} />
            : phase === 'done'
            ? <Check size={16} strokeWidth={2.8} />
            : <RefreshCw size={16} strokeWidth={2.4}
                style={active ? undefined : { transform: `rotate(${pull * 3}deg)` }} />}
          <span>{label}</span>
        </div>
        {onSearch && !active && !searchReady && pull >= TRIGGER && (
          <div className="ptr-hint">Keep pulling to search</div>
        )}
        {active && (
          <div className="ptr-bar" aria-hidden="true">
            <div className="ptr-bar-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        )}
      </div>
    </div>
  ) : null

  return { ref, indicator, refreshing: phase === 'refreshing' }
}
