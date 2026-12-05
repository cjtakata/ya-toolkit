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

// The status bar dims with the backdrop.
//
// iOS tints the status bar (around the Dynamic Island) from what's at the top
// of the page, the strip pinned there (.status-strip), but it only looks again
// when the strip's layout changes, never during a fade, and when it looks it
// reads what's visible on top. So:
//  - the strip's own colour switches in one step the moment a sheet opens or
//    the last one closes, and its overlay (::after, in the old colour) fades out
//    on the backdrop's timing, so the strip fades with the screen;
//  - the strip is taken out for two frames and put back straight away, so iOS
//    can pick up the new colour as the fade starts;
//  - and once more after the fade, when only the new colour is left, so the
//    status bar always ends up matching the sheet, even if iOS read the overlay
//    the first time. (PR 54 had only the first, and iOS read the overlay's old
//    colour, so the status bar was a step behind.)
//
// Counted, so one sheet closing over another doesn't clear it early.
const PAGE_TOP   = '#f8f9fb'   // --bg
const DIMMED_TOP = '#a1a2a3'   // --bg under the backdrop's rgba(0,0,0,.35)
const FADE       = 'opacity .42s cubic-bezier(.65,0,.35,1)'   // the backdrop's fade
const SETTLED_MS = 480          // after the longest fade
let openSheets = 0
let topTarget  = 0        // 1 while any sheet is open: what the strip, and so iOS, shows
let topLook    = 0        // how dimmed the top looks right now, 0 to 1
let topFade    = 'none'   // how to get there
let stripHidden = false
let settleTimer = 0
let nextCloseFade = null  // a swipe-down close finishes on its own timing

const getStrip = () => document.querySelector('.status-strip')

const paintFade = () => {
  const strip = getStrip()
  if (!strip || stripHidden) return
  strip.style.setProperty('--strip-fade-tr', topFade)
  // overlay in the other colour: open, it's the page colour fading out as the top dims
  strip.style.setProperty('--strip-fade', String(topTarget ? 1 - topLook : topLook))
}

// Take the strip out for two frames and put it back, so iOS reads the top again
const nudgeStrip = after => {
  const strip = getStrip()
  if (!strip || stripHidden) return
  stripHidden = true
  strip.style.display = 'none'
  void strip.offsetHeight
  requestAnimationFrame(() => requestAnimationFrame(() => {
    strip.style.display = ''
    void getComputedStyle(strip, '::after').opacity   // lay out at the start value, so the fade runs from it
    stripHidden = false
    after?.()
  }))
}

const setTopDim = (look, fade = FADE) => {
  const target = openSheets > 0 ? 1 : 0
  const strip = getStrip()
  if (strip && target !== topTarget) {
    // Start the overlay at what's showing now, then switch the strip underneath it
    strip.style.setProperty('--strip-fade-tr', 'none')
    strip.style.setProperty('--strip-from', target ? PAGE_TOP : DIMMED_TOP)
    strip.style.setProperty('--strip-fade', String(target ? 1 - topLook : topLook))
    strip.style.background = target ? DIMMED_TOP : PAGE_TOP
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', target ? DIMMED_TOP : PAGE_TOP)
    nudgeStrip(paintFade)
    clearTimeout(settleTimer)
    settleTimer = setTimeout(() => nudgeStrip(), SETTLED_MS)
  }
  topTarget = target
  topLook = look
  topFade = fade
  paintFade()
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
      setTopDim(openSheets ? 1 : 0, nextCloseFade || FADE)
      nextCloseFade = null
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
      setTopDim(dim, animate ? FADE : 'none')   // the top follows the finger too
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
        nextCloseFade = `opacity ${curve}`   // the top clears on the same timing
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
