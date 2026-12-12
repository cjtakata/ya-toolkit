// Press and hold an item on a service's Order tab, then drag it to a new
// place (ServicesTab.jsx's OrderView).
//
// The list is plain buttons. Rows that can move carry data-drag-id; every row
// and section heading carries data-order-id (a heading with no id in
// Planning Center carries an empty one, so it still slides out of the way).
// A press that's held still for HOLD ms lifts the row; moving more than SLOP
// first means scrolling or swiping, and a quick tap still opens the item.
// While a row is lifted, the page doesn't scroll, pull or swipe (touchmove's
// default is cancelled here, before those listeners hear it), and the list
// scrolls by itself near the top and bottom of the screen.
//
// On release, onDrop(ids, before, id) gets every id in the plan in the new
// order (headings included) and the order it was before. The rows stay where
// they were dropped until the plan comes back in its new order; if onDrop
// fails they slide back.
import { useEffect, useLayoutEffect, useRef } from 'react'
import { placeAfter } from './orderPlace.js'

const HOLD = 380     // ms held still before a row lifts
const SLOP = 8       // px a finger may wander while holding
const EDGE = 80      // px from the top or bottom where the list scrolls by itself

export default function useDragOrder({ enabled, order, onDrop }) {
  const ref = useRef(null)
  const drop = useRef(onDrop)
  drop.current = onDrop
  const key = order.join()

  // When the plan comes back in a new order, React reuses the row elements,
  // so clear what dragging left on them before the new order is painted.
  useLayoutEffect(() => () => clear(ref.current), [key])

  useEffect(() => {
    const root = ref.current
    if (!root || !enabled) return
    let s = null

    function down(e) {
      if (s || (e.pointerType === 'mouse' && e.button !== 0) || root.classList.contains('order-saving')) return
      const row = e.target.closest?.('[data-drag-id]')
      if (!row || !root.contains(row)) return
      s = { row, id: row.dataset.dragId, pid: e.pointerId, x0: e.clientX, y0: e.clientY, y: e.clientY, active: false }
      s.timer = setTimeout(lift, HOLD)
    }

    function lift() {
      if (!s) return
      const scroller = s.row.closest('.home-scroll') || document.scrollingElement
      const st = scroller.scrollTop
      const entries = [...root.querySelectorAll('[data-order-id]')].map(el => {
        const r = el.getBoundingClientRect()
        return { el, id: el.dataset.orderId, top: r.top + st, h: r.height }
      })
      const me = entries.find(en => en.el === s.row)
      if (!me) { s = null; return }
      const gap = parseFloat(getComputedStyle(s.row.parentElement).rowGap) || 0
      Object.assign(s, {
        active: true, scroller, st0: st, me, mine: entries.indexOf(me),
        others: entries.filter(en => en !== me), shift: me.h + gap, k: entries.indexOf(me),
      })
      s.row.classList.add('dragging')
      root.classList.add('order-dragging')
      try { s.row.setPointerCapture(s.pid) } catch { /* not every browser */ }
      navigator.vibrate?.(8)
      place()
      s.raf = requestAnimationFrame(tick)
    }

    // Puts the lifted row under the finger and slides the others aside.
    function place() {
      const dy = s.y - s.y0 + (s.scroller.scrollTop - s.st0)
      s.dy = dy
      s.row.style.transform = `translateY(${dy}px) scale(1.02)`
      const center = s.me.top + dy + s.me.h / 2
      let k = 0
      for (const en of s.others) if (en.top + en.h / 2 < center) k++
      s.k = k
      s.others.forEach((en, i) => {
        const off = i >= s.mine && i < k ? -s.shift : i < s.mine && i >= k ? s.shift : 0
        en.el.style.transform = off ? `translateY(${off}px)` : ''
      })
    }

    function tick() {
      if (!s?.active) return
      const sc = s.scroller
      const box = sc === document.scrollingElement ? { top: 0, bottom: innerHeight } : sc.getBoundingClientRect()
      const top = Math.max(box.top, 0), bottom = Math.min(box.bottom, innerHeight) - 60   // tab bar
      const v = s.y < top + EDGE ? -(top + EDGE - s.y) / 5 : s.y > bottom - EDGE ? (s.y - bottom + EDGE) / 5 : 0
      if (v) {
        const before = sc.scrollTop
        sc.scrollTop += Math.round(Math.max(-24, Math.min(24, v)))
        if (sc.scrollTop !== before) place()
      }
      s.raf = requestAnimationFrame(tick)
    }

    function move(e) {
      if (!s || e.pointerId !== s.pid) return
      s.y = e.clientY
      if (!s.active) {
        if (Math.hypot(e.clientX - s.x0, e.clientY - s.y0) > SLOP) cancel()
        return
      }
      place()
    }

    async function up(e) {
      if (!s || e.pointerId !== s.pid) return
      clearTimeout(s.timer)
      if (!s.active) { s = null; return }
      const d = s
      s = null
      cancelAnimationFrame(d.raf)
      // The click that follows the release isn't a tap on the item.
      root.addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => root.removeEventListener('click', swallow, { capture: true }), 400)
      const above = d.others.slice(0, d.k).map(en => en.id)
      const ids = d.k === d.mine ? null : placeAfter(order, d.id, above)
      if (!ids || ids.join() === order.join()) { settle(d, false); return }
      // Slide the row into its gap and hold everything there while it saves.
      const to = d.k > d.mine
        ? d.others[d.k - 1].top + d.others[d.k - 1].h - (d.me.top + d.me.h)
        : d.others[d.k].top - d.me.top
      d.row.style.transition = 'transform .18s ease'
      d.row.style.transform = `translateY(${to}px)`
      d.row.classList.remove('dragging')
      root.classList.remove('order-dragging')
      root.classList.add('order-saving')
      try {
        await drop.current(ids, order, d.id)
      } catch {
        settle(d, true)
      }
      root.classList.remove('order-saving')
    }

    function cancel() {
      if (!s) return
      clearTimeout(s.timer)
      const d = s
      s = null
      if (d.active) { cancelAnimationFrame(d.raf); settle(d, true) }
    }

    // Everything slides back to where it was.
    function settle(d, animate) {
      d.row.classList.remove('dragging')
      root.classList.remove('order-dragging')
      const all = [d.me, ...d.others]
      all.forEach(en => { en.el.style.transition = animate || en !== d.me ? 'transform .18s ease' : ''; en.el.style.transform = '' })
      setTimeout(() => all.forEach(en => { en.el.style.transition = '' }), 200)
    }

    function swallow(e) { e.stopPropagation(); e.preventDefault() }
    function stopScroll(e) { if (s?.active && e.cancelable) e.preventDefault() }
    function noMenu(e) { if (s) e.preventDefault() }

    root.addEventListener('pointerdown', down)
    root.addEventListener('pointermove', move)
    root.addEventListener('pointerup', up)
    root.addEventListener('pointercancel', cancel)
    root.addEventListener('touchmove', stopScroll, { passive: false })
    root.addEventListener('contextmenu', noMenu)
    return () => {
      cancel()
      root.removeEventListener('pointerdown', down)
      root.removeEventListener('pointermove', move)
      root.removeEventListener('pointerup', up)
      root.removeEventListener('pointercancel', cancel)
      root.removeEventListener('touchmove', stopScroll)
      root.removeEventListener('contextmenu', noMenu)
    }
  }, [enabled, key])

  return ref
}

function clear(root) {
  if (!root) return
  root.classList.remove('order-dragging', 'order-saving')
  root.querySelectorAll('[data-order-id]').forEach(el => { el.style.transform = ''; el.style.transition = '' })
}
