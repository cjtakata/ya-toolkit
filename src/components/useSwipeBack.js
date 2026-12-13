import { useEffect, useRef } from 'react'
import { blocksSwipe, LOCK, RATIO } from './useSwipeTabs.js'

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
// instead. The page's [data-swipe-content] follows the finger and the bottom
// bar's pill ([data-view-thumb]) slides along; let go past a quarter of the
// width, or flick, and onView() switches tabs as the new one slides in.
// Usage: useSwipeBack({ pageRef, listRef, onBack, mounted, enabled, view, views, onView })
// mounted: changes when the page element mounts (its id), so the listeners
// attach to it. enabled: false while the page is already sliding out.
// The resting positions come from CSS classes (.services-page-pane.in,
// .services-list-pane.pushed); this only moves the panes while a finger is
// down and on the way to rest, then hands them back to CSS.
// The bottom bar morphs with it: --m on [data-morph-bar] (TabBar.jsx) goes from
// 1 (the service's bar) toward 0 (the app's tabs) as the page moves.

const EDGE = 24             // px from the left edge where a swipe right always goes back
const TAB_COMMIT = 0.25     // share of the width that switches tabs…
const TAB_SHIFT = 0.35      // how far the old tab slides off as the new one comes in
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
      else if (g?.dir === 'tab') slide(g.d, 0)
    }

    // ── Swiping between the page's tabs ──
    const content = () => page.querySelector('[data-swipe-content]')
    const viewThumb = () => document.querySelector('[data-view-thumb]')
    let thumbRest = null      // the pill's own transform, put back if the swipe springs back
    // d: the finger's share of the width, -1 (left) to 1 (right).
    // pos: where the pill sits, in tabs (it follows the finger unless given).
    function slide(d, ms, pos = live.current.index - clamp(d, -1, 1)) {
      const el = content()
      if (el) {
        el.style.transition = ms ? `transform ${ms}ms ${CURVE}, opacity ${ms}ms ${CURVE}` : 'none'
        el.style.transform = d ? `translateX(${d * 100}%)` : ''
        el.style.opacity = d ? String(1 - Math.min(1, Math.abs(d)) * 0.6) : ''
      }
      const th = viewThumb()
      if (th) {
        if (thumbRest === null) thumbRest = th.style.transform
        const grow = parseFloat(th.dataset.grow) || 1
        th.style.transition = ms ? `transform ${ms}ms ${CURVE}` : 'none'
        th.style.transform = `translateX(${(pos * 100) / grow}%)`
      }
    }
    function unslide() {
      const el = content()
      if (el) { el.style.transition = ''; el.style.transform = ''; el.style.opacity = '' }
      const th = viewThumb()
      if (th) {
        th.style.transition = ''
        if (thumbRest !== null) th.style.transform = thumbRest
      }
      thumbRest = null
    }
    // Let go: switch to the tab next door (step -1 or 1), or spring back (0).
    function finishSlide(step, from) {
      const reduce = reducedMotion()
      clearTimeout(settleTimer)
      if (!step) {
        const ms = reduce ? 0 : 200
        slide(0, ms)
        settleTimer = setTimeout(unslide, ms + 40)
        return
      }
      // The pill settles on the new tab while the old content slides off…
      const out = reduce ? 0 : 140
      slide(-step * Math.max(Math.abs(from), TAB_SHIFT), out, live.current.index + step)
      settleTimer = setTimeout(() => {
        const { index, views: keys, onView: go } = live.current
        thumbRest = null
        go?.(keys[index + step])
        // …then the new tab comes in from the other side once React has drawn it.
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const el = content()
          const th = viewThumb()
          if (th) th.style.transition = ''
          if (!el) return
          el.style.transition = 'none'
          el.style.transform = reduce ? '' : `translateX(${step * TAB_SHIFT * 100}%)`
          el.style.opacity = reduce ? '' : '0.4'
          requestAnimationFrame(() => {
            el.style.transition = reduce ? '' : `transform 220ms ${CURVE}, opacity 220ms ${CURVE}`
            el.style.transform = ''
            el.style.opacity = ''
            settleTimer = setTimeout(() => { el.style.transition = '' }, reduce ? 0 : 260)
          })
        }))
      }, out)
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
        if (g.dir === 'tab') unslide()
      }
      const dt = e.timeStamp - g.lastT
      if (dt > 0) g.v = 0.6 * ((t.clientX - g.lastX) / dt) + 0.4 * g.v     // smoothed px/ms
      g.lastX = t.clientX; g.lastT = e.timeStamp
      if (g.dir === 'tab') {
        // Free toward a tab that exists; it drags with resistance past the ends.
        const raw = dx / g.width
        const { index, count } = live.current
        const room = raw > 0 ? index > 0 : index < count - 1
        g.d = room ? clamp(raw, -1, 1) : raw / 4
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
      if (s.dir === 'tab') {
        const d = s.d || 0
        const { index, count } = live.current
        const want = v < -FLICK || (v < FLICK && d < -TAB_COMMIT) ? 1        // next tab
          : v > FLICK || (v > -FLICK && d > TAB_COMMIT) ? -1 : 0             // tab before
        const step = (want === 1 && index < count - 1) || (want === -1 && index > 0) ? want : 0
        finishSlide(step, d)
        return
      }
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
      if (g?.dir === 'tab') { cancelAnimationFrame(frame); frame = 0; finishSlide(0, g.d || 0) }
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
      unslide()
    }
  }, [mounted, pageRef, listRef])
}
