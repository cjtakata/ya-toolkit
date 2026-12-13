import { useEffect, useRef } from 'react'
import { blocksSwipe, LOCK, RATIO, BIAS, FLICK as TAB_FLICK, GLIDE_MIN, GLIDE_MAX, glideCurve, thumbX, currentPos } from './useSwipeTabs.js'

// Swipe right on a pushed page (a service) to go back to the list under it,
// like an iPhone app. The page follows the finger and the list eases back in
// from the left; let go past about a third of the width, or flick right, and
// it finishes sliding out and onBack() runs. Otherwise it springs back.
// The page carries [data-no-swipe], so the tab-bar swipe (useSwipeTabs)
// leaves it alone while it's open.
//
// The page's own tabs (views: Order · Team · Comments) swipe too, the iPhone
// way: swipe left for the next tab, right for the one before. A swipe right
// on the first tab, or one that starts at the screen's left edge, goes back
// instead. The tabs sit side by side in the page's [data-view-track], all
// drawn already, and it moves exactly like the app's main tabs (useSwipeTabs):
// 1:1 with the finger, rubber-banding past the ends, gliding to wherever most
// of a tab is (or the way it was flicked), with the bottom bar's pill
// ([data-view-thumb]) following along. onView() runs on release.
// Usage: useSwipeBack({ pageRef, listRef, onBack, mounted, enabled, view, views, onView })
// mounted: changes when the page element mounts (its id), so the listeners
// attach to it. enabled: false while the page is already sliding out.
// The resting positions come from CSS classes (.services-page-pane.in,
// .services-list-pane.pushed); this only moves the panes while a finger is
// down and on the way to rest, then hands them back to CSS.
// The bottom bar morphs with it: --m on [data-morph-bar] (TabBar.jsx) goes from
// 1 (the service's bar) toward 0 (the app's tabs) as the page moves.

const EDGE = 24             // px from the left edge where a swipe right always goes back
const COMMIT = 0.35         // share of the width that sends it back…
const FLICK  = 0.3          // …or a rightward flick this fast, in px/ms
const LIST_SHIFT = 0.28     // the list sits 28% to the left under the page (index.css)
const LIST_DIM   = 0.6      // and at this opacity
const CURVE = 'cubic-bezier(.22,.8,.24,1)'   // same as .services-pane

const morphBar = () => document.querySelector('[data-morph-bar]')
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
// Works from the left edge too: iPhone's own edge swipe is off (blockEdgeSwipe.js).

export default function useSwipeBack({ pageRef, listRef, onBack, mounted, enabled = true, view = null, views = [], onView }) {
  const live = useRef(null)
  live.current = { onBack, enabled, onView, views, index: Math.max(0, views.indexOf(view)), count: views.length }

  useEffect(() => {
    const page = pageRef.current
    if (!page) return
    let g = null
    let frame = 0
    let settleTimer = 0
    let swallowClickUntil = 0

    // p: how far the page has moved right, 0 (in) to 1 (gone). ms = 0 follows the finger.
    function place(p, ms) {
      const t = ms ? `transform ${ms}ms ${CURVE}, opacity ${ms}ms ${CURVE}` : 'none'
      page.style.transition = t
      page.style.transform = `translateX(${p * 100}%)`
      const list = listRef.current
      if (list) {
        list.style.transition = t
        list.style.transform = `translateX(${-(1 - p) * LIST_SHIFT * 100}%)`
        list.style.opacity = String(LIST_DIM + (1 - LIST_DIM) * p)
      }
      const bar = morphBar()
      if (bar) {
        bar.style.transition = ms ? `--m ${ms}ms ${CURVE}` : 'none'
        bar.style.setProperty('--m', String(1 - p))
      }
    }
    function release() {
      for (const el of [page, listRef.current]) {
        if (!el) continue
        el.style.transition = ''; el.style.transform = ''; el.style.opacity = ''
      }
      const bar = morphBar()
      if (bar) { bar.style.transition = ''; bar.style.removeProperty('--m') }
    }

    function start(e) {
      g = null
      if (e.touches.length !== 1 || !live.current.enabled) return
      const t = e.touches[0]
      if (blocksSwipe(e.target, page)) return
      g = { x: t.clientX, y: t.clientY, dir: null, p: 0, v: 0, lastX: t.clientX, lastT: e.timeStamp, edge: t.clientX < EDGE }
    }

    function draw() {
      frame = 0
      if (g?.dir === 'x') place(g.p, 0)
      else if (g?.dir === 'tab') slide(g.pos, 0)
    }

    // ── Swiping between the page's tabs (same feel as useSwipeTabs) ──
    const viewTrack = () => page.querySelector('[data-view-track]')
    const viewThumb = () => document.querySelector('[data-view-thumb]')
    // pos is a tab index, fractional while dragging; ms = 0 follows the finger.
    function slide(pos, ms, curve = glideCurve(1)) {
      const t = ms ? `transform ${ms}ms ${curve}` : 'none'
      const tr = viewTrack(), th = viewThumb()
      if (tr) { tr.style.transition = t; tr.style.transform = `translateX(${-pos * 100}%)` }
      if (th) {
        th.style.transition = t
        th.style.transform = thumbX(clamp(pos, 0, live.current.count - 1), Number(th.dataset.grow) || 1)
      }
    }
    function finishSlide(s, e) {
      const { index, count, views: keys, onView: go } = live.current
      const max = count - 1
      const v = e && e.timeStamp - s.lastT <= 90 ? s.v : 0      // finger stopped before lifting: no flick
      let target
      if (Math.abs(v) > TAB_FLICK) target = v < 0 ? Math.floor(s.pos) + 1 : Math.ceil(s.pos) - 1
      else target = Math.round(s.pos + ((s.dx || 0) < 0 ? BIAS : -BIAS))
      target = e ? clamp(target, 0, max) : index
      const left = Math.abs(target - s.pos) * s.width
      const ms = reducedMotion() ? 0 : Math.round(clamp(300 + left * 0.4, GLIDE_MIN, GLIDE_MAX))
      const toward = Math.max(0, -v * Math.sign(target - s.pos))
      const y1 = left > 1 ? clamp((toward * ms * 0.22) / left, 0, 1) : 1
      slide(target, ms, glideCurve(y1))
      clearTimeout(settleTimer)
      settleTimer = setTimeout(() => {           // hand the transition back to CSS for taps
        const tr = viewTrack(), th = viewThumb()
        if (tr) tr.style.transition = ''
        if (th) th.style.transition = ''
      }, ms + 50)
      if (target !== index) go?.(keys[target])
    }

    function move(e) {
      if (!g) return
      if (e.touches.length !== 1) { cancel(); return }
      const t = e.touches[0]
      const dx = t.clientX - g.x, dy = t.clientY - g.y
      if (!g.dir) {
        if (Math.abs(dx) < LOCK && Math.abs(dy) < LOCK) return
        // Up/down, pull-to-search, or a dragged order item: not ours.
        if (e.defaultPrevented || Math.abs(dx) < Math.abs(dy) * RATIO) { g = null; return }
        const { index, count } = live.current
        if (dx > 0 && (g.edge || index === 0)) g.dir = 'x'                 // back to the list
        else if (dx > 0 || (dx < 0 && index < count - 1)) g.dir = 'tab'    // the tab next door
        else { g = null; return }                                          // left on the last tab
        g.width = page.clientWidth || window.innerWidth
        clearTimeout(settleTimer)
        if (g.dir === 'tab') {
          const tr = viewTrack()
          g.from = tr ? currentPos(tr, g.width) : index      // catch a slide in flight
        }
      }
      const dt = e.timeStamp - g.lastT
      if (dt > 0) g.v = 0.6 * ((t.clientX - g.lastX) / dt) + 0.4 * g.v     // smoothed px/ms
      g.lastX = t.clientX; g.lastT = e.timeStamp
      if (g.dir === 'tab') {
        // 1:1 with the finger from the first touch; rubber-band past the ends.
        const max = live.current.count - 1
        const raw = g.from - dx / g.width
        const edge = clamp(raw, 0, max)
        g.pos = edge + (raw - edge) * 0.3
        g.dx = dx
      } else g.p = clamp(dx / g.width, 0, 1)
      if (!frame) frame = requestAnimationFrame(draw)
    }

    function end(e) {
      if (!g) return
      const s = g; g = null
      if (s.dir !== 'x' && s.dir !== 'tab') return
      cancelAnimationFrame(frame); frame = 0
      swallowClickUntil = performance.now() + 350
      const v = e.timeStamp - s.lastT > 90 ? 0 : s.v      // finger stopped before lifting: no flick
      if (s.dir === 'tab') { finishSlide(s, e); return }
      const back = v > FLICK || (v > -FLICK && s.p > COMMIT)
      const to = back ? 1 : 0
      const ms = reducedMotion() ? 0 : Math.round(clamp(Math.abs(to - s.p) * 400, 180, 340))
      place(to, ms)
      clearTimeout(settleTimer)
      // Once it's at rest, the CSS classes say the same thing; hand back to them.
      settleTimer = setTimeout(release, ms + 50)
      if (back) live.current.onBack?.()
    }

    function cancel() {
      if (g?.dir === 'tab') { cancelAnimationFrame(frame); frame = 0; finishSlide(g, null) }
      else if (g?.dir === 'x') {
        cancelAnimationFrame(frame); frame = 0
        place(0, reducedMotion() ? 0 : 180)
        clearTimeout(settleTimer)
        settleTimer = setTimeout(release, 230)
      }
      g = null
    }

    // A swipe that ends over a row shouldn't also open it.
    function click(e) {
      if (performance.now() < swallowClickUntil) { e.preventDefault(); e.stopPropagation() }
    }

    const passive = { passive: true }
    page.addEventListener('touchstart', start, passive)
    page.addEventListener('touchmove', move, passive)
    page.addEventListener('touchend', end, passive)
    page.addEventListener('touchcancel', cancel, passive)
    page.addEventListener('click', click, true)
    return () => {
      cancelAnimationFrame(frame); clearTimeout(settleTimer)
      page.removeEventListener('touchstart', start, passive)
      page.removeEventListener('touchmove', move, passive)
      page.removeEventListener('touchend', end, passive)
      page.removeEventListener('touchcancel', cancel, passive)
      page.removeEventListener('click', click, true)
      // Leaving mid-glide (the page unmounting): don't strand the list.
      const list = listRef.current
      if (list) { list.style.transition = ''; list.style.transform = ''; list.style.opacity = '' }
      const bar = morphBar()
      if (bar) { bar.style.transition = ''; bar.style.removeProperty('--m') }
    }
  }, [mounted, pageRef, listRef])
}
