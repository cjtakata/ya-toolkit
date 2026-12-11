import { useEffect, useRef } from 'react'

// Swipe left/right to move between the tab-bar tabs (Home ⇄ People ⇄ Services ⇄ Profile),
// in the same order as the bottom tab bar. The pages sit side by side in a track
// (.tab-pager > .tab-track > .tab-view…), so the next page is already drawn as
// it slides in, and the tab bar's pill ([data-tab-thumb]) follows the finger.
// Usage: const ref = useSwipeTabs({ tabs, tab, onSwipe })
//        <div className="tab-pager" ref={ref}><div className="tab-track">…</div></div>
// onSwipe(nextTab) is called the moment a swipe is released toward a new tab.
// The track's resting position comes from React (trackStyle/thumbStyle below);
// this hook only moves it while a finger is down and on the way to rest.
//
// What keeps it feeling native:
// · Listeners are passive, so they never hold up the browser's own scrolling.
//   `touch-action: pan-y` on the pages (index.css) is what keeps a sideways
//   drag from scrolling, so no preventDefault is needed.
// · The page moves 1:1 with the finger from where it first touched, one write
//   per frame, and you can catch it mid-slide.
// · Release goes wherever most of the page is (or the way it was flicked), then
//   glides there over 340–460ms, leaving at the finger's own speed.
//
// Gestures that start on a text field, inside anything that scrolls sideways,
// on [data-no-swipe], or right at the screen's edge (Safari's own back swipe)
// are left alone.
export const LOCK   = 6       // px of movement before deciding sideways vs. up/down
export const RATIO  = 1.15    // sideways must beat vertical by this much
const BIAS   = 0.15    // with round(): a drag of ~35% of the width switches tabs…
const FLICK  = 0.3     // …and so does a flick this fast, in px/ms
export const EDGE   = 16      // px at each screen edge reserved for the browser
// Release: a decelerating glide (ease-out-quint shape) that starts at the
// finger's speed. A flick carries straight in; a slow release eases in and out.
const GLIDE_MIN = 340, GLIDE_MAX = 460   // ms; never shorter, so small distances don't snap
const glideCurve = y1 => `cubic-bezier(.22,${y1.toFixed(3)},.36,1)`
const DEFAULT_CURVE = glideCurve(1)

export const trackStyle = i => ({ transform: `translateX(${-i * 100}%)` })
// inset: the pill's gap from each edge of its bar, in px (matches the bar's padding in index.css).
// grow: how many times wider the current tab is than the others (1 = all equal).
// The pill is the current tab's width, and tab i's left edge sits i narrow tabs
// in, so it moves i/grow of its own width per tab.
export const thumbStyle = (i, n, inset = 2, grow = 1) => ({
  width: `calc((100% - ${inset * 2}px) * ${grow} / ${n - 1 + grow})`,
  transform: thumbX(i, grow),
})
const thumbX = (pos, grow = 1) => `translateX(${(pos * 100) / grow}%)`

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export function blocksSwipe(target, root) {
  for (let n = target; n && n !== root; n = n.parentElement) {
    if (n.matches?.('input, textarea, select, [contenteditable="true"], [data-no-swipe]')) return true
    if (n.scrollWidth > n.clientWidth + 1) {
      const ox = getComputedStyle(n).overflowX
      if (ox === 'auto' || ox === 'scroll') return true
    }
  }
  return false
}

// Where the track is right now in tab units, mid-slide included.
function currentPos(track, width) {
  const m = getComputedStyle(track).transform
  if (!m || m === 'none') return 0
  const tx = new DOMMatrixReadOnly(m).m41
  return -tx / width
}

export default function useSwipeTabs({ tabs, tab, onSwipe, enabled = true }) {
  const ref  = useRef(null)
  const live = useRef(null)
  live.current = { tabs, tab, onSwipe }

  useEffect(() => {
    const root = ref.current
    if (!root || !enabled) return
    let g = null                 // the gesture in progress
    let frame = 0
    let settleTimer = 0
    let swallowClickUntil = 0

    const track = () => root.querySelector(':scope > .tab-track')
    const thumb = () => document.querySelector('[data-tab-thumb]')

    // pos is a tab index, fractional while dragging; ms = 0 means follow the finger.
    function place(pos, ms, curve = DEFAULT_CURVE) {
      const n = live.current.tabs.length
      const t = ms ? `transform ${ms}ms ${curve}` : 'none'
      const tr = track(), th = thumb()
      if (tr) { tr.style.transition = t; tr.style.transform = `translateX(${-pos * 100}%)` }
      if (th) { th.style.transition = t; th.style.transform = thumbX(clamp(pos, 0, n - 1), Number(th.dataset.grow) || 1) }
    }

    function start(e) {
      g = null
      if (e.touches.length !== 1) return
      const t = e.touches[0]
      if (t.clientX < EDGE || t.clientX > window.innerWidth - EDGE) return
      if (!e.target.closest?.('.tab-view') || blocksSwipe(e.target, root)) return
      g = { x: t.clientX, y: t.clientY, dir: null, pos: 0, v: 0, lastX: t.clientX, lastT: e.timeStamp }
    }

    function draw() {
      frame = 0
      if (g?.dir === 'x') place(g.pos, 0)
    }

    function move(e) {
      if (!g) return
      if (e.touches.length !== 1) { cancel(); return }
      const t = e.touches[0]
      const dx = t.clientX - g.x, dy = t.clientY - g.y
      if (!g.dir) {
        if (Math.abs(dx) < LOCK && Math.abs(dy) < LOCK) return
        // Up/down, or pull-to-refresh already has it: leave it to the browser.
        if (e.defaultPrevented || Math.abs(dx) < Math.abs(dy) * RATIO) { g = null; return }
        g.dir = 'x'
        g.width = root.clientWidth || window.innerWidth
        const tr = track()
        g.from = tr ? currentPos(tr, g.width) : live.current.tabs.indexOf(live.current.tab)   // catch a slide in flight
        clearTimeout(settleTimer)
      }
      const dt = e.timeStamp - g.lastT
      if (dt > 0) g.v = 0.6 * ((t.clientX - g.lastX) / dt) + 0.4 * g.v     // smoothed px/ms
      g.lastX = t.clientX; g.lastT = e.timeStamp
      g.dx = dx

      // 1:1 with the finger from the first touch; rubber-band past the ends.
      const max = live.current.tabs.length - 1
      const raw = g.from - dx / g.width
      const edge = clamp(raw, 0, max)
      g.pos = edge + (raw - edge) * 0.3
      if (!frame) frame = requestAnimationFrame(draw)
    }

    function end(e) {
      if (!g) return
      const s = g; g = null
      if (s.dir !== 'x') return
      cancelAnimationFrame(frame); frame = 0
      swallowClickUntil = performance.now() + 350

      const { tabs, tab, onSwipe } = live.current
      const max = tabs.length - 1
      const v = e.timeStamp - s.lastT > 90 ? 0 : s.v     // finger stopped before lifting: no flick
      let target
      if (Math.abs(v) > FLICK) target = v < 0 ? Math.floor(s.pos) + 1 : Math.ceil(s.pos) - 1
      else target = Math.round(s.pos + (s.dx < 0 ? BIAS : -BIAS))
      target = clamp(target, 0, max)

      // Glide the rest of the way. Longer distances take a little longer. The
      // curve's starting slope is set so the page leaves at the finger's speed
      // when it's moving toward the target (curve slope at 0 is y1/x1, in
      // distance-per-duration units), and from rest when it isn't.
      const left = Math.abs(target - s.pos) * s.width
      const ms = reducedMotion() ? 0 : Math.round(clamp(300 + left * 0.4, GLIDE_MIN, GLIDE_MAX))
      // finger speed toward the target, px/ms (moving left = toward a higher index)
      const toward = Math.max(0, -v * Math.sign(target - s.pos))
      const y1 = left > 1 ? clamp((toward * ms * 0.22) / left, 0, 1) : 1
      place(target, ms, glideCurve(y1))
      clearTimeout(settleTimer)
      settleTimer = setTimeout(() => {            // hand the transition back to CSS for taps
        const tr = track(), th = thumb()
        if (tr) tr.style.transition = ''
        if (th) th.style.transition = ''
      }, ms + 50)
      if (tabs[target] !== tab) onSwipe(tabs[target])
    }

    function cancel() {
      if (g?.dir === 'x') {
        cancelAnimationFrame(frame); frame = 0
        const { tabs, tab } = live.current
        place(tabs.indexOf(tab), reducedMotion() ? 0 : GLIDE_MIN)
      }
      g = null
    }

    // A swipe that ends over a card shouldn't also open it.
    function click(e) {
      if (performance.now() < swallowClickUntil) { e.preventDefault(); e.stopPropagation() }
    }

    const passive = { passive: true }
    root.addEventListener('touchstart', start, passive)
    root.addEventListener('touchmove', move, passive)
    root.addEventListener('touchend', end, passive)
    root.addEventListener('touchcancel', cancel, passive)
    root.addEventListener('click', click, true)
    return () => {
      cancelAnimationFrame(frame); clearTimeout(settleTimer)
      root.removeEventListener('touchstart', start, passive)
      root.removeEventListener('touchmove', move, passive)
      root.removeEventListener('touchend', end, passive)
      root.removeEventListener('touchcancel', cancel, passive)
      root.removeEventListener('click', click, true)
    }
  }, [enabled])

  return ref
}
