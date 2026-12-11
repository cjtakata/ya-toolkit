import { useCallback, useEffect, useRef } from 'react'
import { isDue } from './freshness.js'

// Keeps a page's data up to date by itself, so nobody has to pull to refresh:
//   • when the app opens or comes back to the foreground
//   • when `kick` changes (App passes the tab, so switching tabs refreshes)
//   • when a pause ends (a sheet closes)
//   • about every minute while the app is open and on screen
// The first three only refresh when the data is at least MIN_GAP old, so a
// quick run of swipes doesn't fire a request per tab.
//
// refresh() should fetch quietly (no loading screen, no spinners) and swap in
// only what changed (freshness.js keepSame), then move updatedAt forward.
// Nothing runs while `paused` (a sheet or an edit is open), before the first
// load (updatedAt empty), or while the last refresh is still out.
// A failed refresh waits the same gap before the next try.
export const EVERY   = 60_000
export const MIN_GAP = 15_000
const TICK = 10_000

export default function useAutoRefresh({ refresh, updatedAt, paused = false, kick, every = EVERY, minGap = MIN_GAP }) {
  const live = useRef({})
  live.current = { refresh, updatedAt, paused, every, minGap }
  const busy = useRef(false)
  const tried = useRef(0)

  const run = useCallback(gap => {
    const s = live.current
    if (busy.current || s.paused || document.visibilityState !== 'visible') return
    if (!isDue({ updatedAt: s.updatedAt, triedAt: tried.current, gap })) return
    busy.current = true
    tried.current = Date.now()
    Promise.resolve().then(() => s.refresh()).catch(() => {}).finally(() => { busy.current = false })
  }, [])

  // Every minute while open, and on coming back to the app
  useEffect(() => {
    const t = setInterval(() => run(live.current.every), TICK)
    const back = () => { if (document.visibilityState === 'visible') run(live.current.minGap) }
    document.addEventListener('visibilitychange', back)
    window.addEventListener('pageshow', back)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', back)
      window.removeEventListener('pageshow', back)
    }
  }, [run])

  // A tab switch, or a sheet closing
  useEffect(() => { if (!paused) run(minGap) }, [paused, kick, run, minGap])
}
