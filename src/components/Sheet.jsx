import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

// iOS-style sheet: slides up over the app (eased in and out) and dims what's
// behind it. Closes on "Done", a tap on the backdrop, Escape, or a drag down
// from the TOP of the sheet — the grabber and header row only, so scrolling,
// typing and pinch-zooming inside the content never move the sheet.
//
//   title    – header title; pass null for a headless sheet (its content brings
//              its own top row — mark it with data-sheet-handle to make it draggable)
//   showTitle – false keeps just the Done button (the title is still read by screen readers)
//   tall     – open at full sheet height (for content that loads in, like a profile)
//
// It renders into <body>, so a sheet opened from inside a page (like People's
// Filters) covers the screen even though the pages slide on a transformed track.
const CLOSE_DISTANCE = 0.35   // drag at least 35% of the sheet's height…
const FLICK_SPEED    = 0.9    // …or flick at least this fast (px per ms)…
const FLICK_MIN      = 70     // …and at least this far, so a small bump never closes it

// The status bar dims with the backdrop: --sheet-dim drives the status strip's
// colour (index.css). 1 while any sheet is open, 0 once none is, and in between
// while a sheet is dragged down. Counted, so one sheet closing over another
// doesn't clear it early.
//
// iOS tints the status bar itself (around the Dynamic Island) from the strip's
// colour, but only reads it again when the top of the page changes layout, not
// when the colour fades. So once the fade settles (open or closed, not mid-drag)
// the strip is taken out for a frame and put back, which makes iOS read the new
// colour, and theme-color is set to match.
const PAGE_TOP   = '#f8f9fb'   // --bg
const DIMMED_TOP = '#a1a2a3'   // --bg under the backdrop's rgba(0,0,0,.35)
const FADE_MS    = 460         // the backdrop's .42s fade, plus a little
let openSheets = 0
let refreshTimer = 0
let lastTop = PAGE_TOP
const refreshStatusBar = f => {
  const color = f ? DIMMED_TOP : PAGE_TOP
  if (color === lastTop) return
  lastTop = color
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color)
  const strip = document.querySelector('.status-strip')
  if (!strip) return
  strip.style.display = 'none'
  void strip.offsetHeight   // make the browser lay out without it
  requestAnimationFrame(() => requestAnimationFrame(() => { strip.style.display = '' }))
}
const setTopDim = (f, dragging = false) => {
  const html = document.documentElement
  html.style.setProperty('--sheet-dim', String(f))
  html.classList.toggle('sheet-dragging', dragging)
  clearTimeout(refreshTimer)
  if (!dragging && (f === 0 || f === 1)) refreshTimer = setTimeout(() => refreshStatusBar(f), FADE_MS)
}

export default function Sheet({ open, title = null, showTitle = true, tall = false, onClose, children }) {
  const [mounted, setMounted] = useState(open)
  const [shown, setShown]     = useState(false)
  const sheetRef   = useRef(null)
  const bodyRef    = useRef(null)
  const backRef    = useRef(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (open) {
      setMounted(true)
      const id = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)))
      return () => cancelAnimationFrame(id)
    }
    setShown(false)
    const t = setTimeout(() => setMounted(false), 450)   // let the slide-down finish
    return () => clearTimeout(t)
  }, [open])

  useEffect(() => {
    if (!open) return
    // an open menu or field inside the sheet handles Escape first (preventDefault)
    const onKey = e => { if (e.key === 'Escape' && !e.defaultPrevented) onCloseRef.current() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  useEffect(() => { if (open && bodyRef.current) bodyRef.current.scrollTop = 0 }, [open])

  // Dim the top with the backdrop while shown; every way of closing (Done, a tap
  // outside, a swipe down, Escape, going to another page, unmounting) ends here.
  useEffect(() => {
    if (!shown) return
    openSheets++
    setTopDim(1)
    return () => {
      openSheets = Math.max(0, openSheets - 1)
      setTopDim(openSheets ? 1 : 0)
    }
  }, [shown])

  // ── Drag to dismiss, from the handle area only ────────────────────
  useEffect(() => {
    const sheet = sheetRef.current
    if (!mounted || !sheet) return
    let startY = 0, dy = 0, samples = [], active = false

    const isHandle = target =>
      !!target.closest('.sheet-handle, .sheet-head, [data-sheet-handle]') &&
      !target.closest('button, a, input, textarea, select')

    const paint = (y, animate) => {
      sheet.style.transition = animate ? '' : 'none'
      sheet.style.transform  = y > 0 ? `translateY(${y}px)` : ''
      const back = backRef.current
      const dim = y > 0 ? Math.max(0, 1 - y / (sheet.offsetHeight || 1)) : 1
      if (back) {
        back.style.transition = animate ? '' : 'none'
        back.style.opacity = y > 0 ? String(dim) : ''
      }
      setTopDim(dim, !animate)   // the status bar follows the finger too
    }

    function start(y, target) {
      if (!isHandle(target)) return
      active = true; startY = y; dy = 0
      samples = [{ y, t: performance.now() }]
    }
    function move(y, e) {
      if (!active) return
      e.cancelable && e.preventDefault()
      const raw = y - startY
      // Pulling up past the top meets resistance instead of lifting the sheet
      dy = raw > 0 ? raw : raw / 6
      paint(Math.max(0, dy), false)
      const now = performance.now()
      samples.push({ y, t: now })
      while (samples.length > 2 && now - samples[0].t > 100) samples.shift()   // last ~100ms
    }
    function end() {
      if (!active) return
      active = false
      const now = performance.now()
      const first = samples[0], last = samples[samples.length - 1]
      // Speed over the final ~100ms; holding still before letting go isn't a flick
      const speed = (now - last.t > 80) ? 0 : (last.y - first.y) / Math.max(1, last.t - first.t)
      const farEnough = dy > (sheet.offsetHeight || 600) * CLOSE_DISTANCE
      const flicked   = speed > FLICK_SPEED && dy > FLICK_MIN
      if (farEnough || flicked) {
        // Finish the close at the speed the finger let go with — no slow start.
        // Ease-OUT only, timed from the distance left and the release speed.
        const remaining = Math.max(0, (sheet.offsetHeight || 600) - dy)
        const v  = Math.max(speed, 1.1)                         // px per ms; a slow drag still finishes briskly
        const ms = Math.round(Math.min(320, Math.max(160, remaining / v)))
        const curve = `${ms}ms cubic-bezier(.2,.75,.35,1)`
        sheet.style.transition = `transform ${curve}`
        sheet.style.transform = ''
        if (backRef.current) { backRef.current.style.transition = `opacity ${curve}`; backRef.current.style.opacity = '' }
        onCloseRef.current()
      } else {
        paint(0, true)   // ease back into place
      }
    }
    function cancel() { if (active) { active = false; paint(0, true) } }

    const ts = e => {
      if (e.touches.length > 1) { cancel(); return }      // two fingers = pinch, not a drag
      start(e.touches[0].clientY, e.target)
    }
    const tm = e => {
      if (!active) return
      if (e.touches.length > 1) { cancel(); return }
      move(e.touches[0].clientY, e)
    }
    const pd = e => { if (e.pointerType === 'mouse') start(e.clientY, e.target) }
    const pm = e => { if (e.pointerType === 'mouse') move(e.clientY, e) }
    const pu = e => { if (e.pointerType === 'mouse') end() }

    // A swipe that starts in the sheet stays in the sheet. If the content is too
    // short to scroll (or the swipe isn't in the content), stop the browser from
    // handing it to the page underneath.
    const layer = sheet.parentElement
    const keepInSheet = e => {
      if (active || e.touches.length > 1) return       // drags handled above; let pinch zoom through
      const body = bodyRef.current
      const scrollable = body && body.contains(e.target) && body.scrollHeight > body.clientHeight + 1
      const ownScroll = e.target.closest?.('textarea')
      if (!scrollable && !ownScroll && e.cancelable) e.preventDefault()
    }
    layer.addEventListener('touchmove', keepInSheet, { passive: false })

    sheet.addEventListener('touchstart', ts, { passive: true })
    sheet.addEventListener('touchmove', tm, { passive: false })
    sheet.addEventListener('touchend', end)
    sheet.addEventListener('touchcancel', cancel)
    sheet.addEventListener('pointerdown', pd)
    window.addEventListener('pointermove', pm)
    window.addEventListener('pointerup', pu)
    return () => {
      layer.removeEventListener('touchmove', keepInSheet)
      sheet.removeEventListener('touchstart', ts)
      sheet.removeEventListener('touchmove', tm)
      sheet.removeEventListener('touchend', end)
      sheet.removeEventListener('touchcancel', cancel)
      sheet.removeEventListener('pointerdown', pd)
      window.removeEventListener('pointermove', pm)
      window.removeEventListener('pointerup', pu)
    }
  }, [mounted])

  if (!mounted) return null
  return createPortal(
    <div className={`sheet-layer${shown ? ' shown' : ''}`}>
      <div className="sheet-backdrop" ref={backRef} onClick={onClose} />
      <div className={`sheet${tall ? ' sheet-tall' : ''}`} ref={sheetRef} role="dialog" aria-modal="true" aria-label={title || undefined}>
        <div className="sheet-handle" aria-hidden="true"><div className="sheet-grabber" /></div>
        {title !== null && (
          <div className={`sheet-head${showTitle ? '' : ' sheet-head-plain'}`}>
            {showTitle && <span className="sheet-title">{title}</span>}
            <button className="sheet-done" onClick={onClose}>Done</button>
          </div>
        )}
        <div className="sheet-body" ref={bodyRef}>{children}</div>
      </div>
    </div>,
    document.body,
  )
}
