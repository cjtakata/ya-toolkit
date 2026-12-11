import { useEffect, useRef, useState } from 'react'

// Gestures tour: opened from Profile → Gestures tour. It takes the leader to
// the real Home page, greys the screen out, and lights up the part each step
// is about while they do the gesture for real on the live app:
//   1. swipe left to People   2. swipe right back to Home
//   3. pull down to refresh   4. pull further to search
// A step moves on by itself once the gesture happens (App passes the current
// tab, and `signal` is a ref App calls with 'refresh' or 'search' when those
// fire). Next moves on without doing it; Skip, or Escape, ends the tour.
//
// The grey layer lets touches through so swipes and pulls reach the page, but
// taps on the page and tab bar are swallowed, so a stray tap can't open a
// guest or jump tabs mid-tour. Keep the words in step with useSwipeTabs.js
// and usePullToRefresh.jsx if those gestures change.

const STEPS = [
  {
    target: 'tabbar', hint: 'swipe-left', done: ({ tab }) => tab === 'search',
    title: 'Swipe between tabs',
    body: 'Put your finger on the page and swipe left to go to People. Watch the bar at the bottom follow along.',
  },
  {
    target: 'tabbar', hint: 'swipe-right', done: ({ tab }) => tab === 'home',
    title: 'Now swipe right',
    body: 'Swipe right to go back to Home. The tabs come in the same order as the bar: Home, People, Services, Profile.',
  },
  {
    target: 'top', hint: 'pull', signal: 'refresh',
    title: 'Pull down to refresh',
    body: 'From the top of the page, pull down. When it says Release to refresh, let go and the page reloads.',
    nudge: { on: 'search', text: 'That pull went far enough to open search. Close it, then let go a little sooner, at Release to refresh.' },
  },
  {
    target: 'top', hint: 'pull-far', signal: 'search',
    title: 'Pull further to search',
    body: "Pull down again, but don't let go at Release to refresh. Keep going until it says Release to search, then let go.",
    nudge: { on: 'refresh', text: "That one refreshed. Try again and keep pulling past Release to refresh." },
    last: 'Search opens over the page, and that finishes the tour.',
  },
]

// The lit-up area: the tab bar, or the top of the page you're on down to the
// end of its title (where the pull prompts show), measured every frame so it
// follows the page as it slides and as a pull opens up.
function measure(target) {
  if (target === 'tabbar') {
    const r = document.querySelector('.tabbar-row')?.getBoundingClientRect()
    return r && { left: r.left, top: r.top, width: r.width, height: r.height }
  }
  const view = document.querySelector('.tab-view:not([aria-hidden])')
  const head = view?.querySelector('.section-head, .people-head')
  if (!view || !head) return null
  const v = view.getBoundingClientRect(), h = head.getBoundingClientRect()
  return { left: v.left, top: v.top, width: v.width, height: Math.max(56, h.bottom - v.top) }
}
const same = (a, b) => a === b || (a && b && ['left', 'top', 'width', 'height'].every(k => Math.abs(a[k] - b[k]) < 0.5))

export default function GestureTour({ tab, signal, onEnd }) {
  const [step, setStep] = useState(0)
  const [nudged, setNudged] = useState(false)
  const [rect, setRect] = useState(null)
  const s = STEPS[step]

  function next() {
    setNudged(false)
    if (step + 1 >= STEPS.length) onEnd()
    else setStep(step + 1)
  }
  const live = useRef({})
  live.current = { s, next }

  // Swipes: the tab the leader landed on
  useEffect(() => { if (s.done?.({ tab })) next() }, [tab])     // eslint-disable-line react-hooks/exhaustive-deps

  // Pulls: App calls signal.current('refresh' | 'search')
  useEffect(() => {
    signal.current = kind => {
      const { s, next } = live.current
      if (kind === s.signal) next()
      else if (kind === s.nudge?.on) setNudged(true)
    }
    return () => { signal.current = null }
  }, [signal])

  // Follow the lit-up area
  useEffect(() => {
    let frame = 0, last = null
    const tick = () => {
      const r = measure(s.target)
      if (!same(r, last)) { last = r; setRect(r) }
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [s.target])

  // Swallow taps on the app underneath; Escape ends the tour
  useEffect(() => {
    function block(e) {
      if (e.target.closest?.('.app-body')) { e.preventDefault(); e.stopPropagation() }
    }
    function onKey(e) { if (e.key === 'Escape') onEnd() }
    document.addEventListener('click', block, true)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('click', block, true)
      document.removeEventListener('keydown', onKey)
    }
  }, [onEnd])

  const pad = s.target === 'tabbar' ? 6 : 4
  const hole = rect && {
    left: rect.left - pad, top: rect.top - pad,
    width: rect.width + pad * 2, height: rect.height + pad * 2,
  }
  // Where the practice finger plays: mid-page for swipes, inside the lit-up top for pulls
  const view = document.querySelector('.tab-view:not([aria-hidden])')?.getBoundingClientRect()
  const finger = s.hint.startsWith('swipe')
    ? view && { left: view.left + view.width / 2, top: view.top + view.height * 0.42 }
    : rect && { left: rect.left + rect.width / 2, top: rect.top + 18 }

  return (
    <div className="tour-layer" aria-live="polite">
      {hole
        ? <div className={`tour-hole${s.target === 'tabbar' ? ' tour-hole-pill' : ''}`} style={hole} />
        : <div className="tour-dim" />}
      {finger && <span key={step} className={`tour-finger tour-${s.hint}`} style={finger} aria-hidden="true" />}
      <div className="tour-card" role="dialog" aria-label="Gestures tour">
        <div className="tour-count">{step + 1} of {STEPS.length}</div>
        <div className="tour-title">{s.title}</div>
        <p className="tour-body">{nudged ? s.nudge.text : s.body}</p>
        {s.last && <p className="tour-body tour-sub">{s.last}</p>}
        <div className="tour-actions">
          <button type="button" className="tour-skip" onClick={onEnd}>Skip tour</button>
          <button type="button" className="tour-next" onClick={next}>{step + 1 < STEPS.length ? 'Next' : 'Finish'}</button>
        </div>
      </div>
    </div>
  )
}
