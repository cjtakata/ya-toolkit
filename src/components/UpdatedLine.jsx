import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { updatedLabel } from './freshness.js'

// The small "Updated 2 min ago" line at the top of a page. The app refreshes
// by itself (useAutoRefresh.js); a tap here is the manual backup, and asks
// Planning Center for the very latest (onRefresh should fetch with ?fresh=1).
export default function UpdatedLine({ at, onRefresh, className = '' }) {
  const [, tick] = useState(0)
  const [state, setState] = useState('idle')    // idle | busy | error
  useEffect(() => {
    const t = setInterval(() => tick(n => n + 1), 30_000)
    return () => clearInterval(t)
  }, [])

  if (!at && state === 'idle') return null
  async function tap() {
    if (state === 'busy') return
    setState('busy')
    try { await onRefresh(); setState('idle') } catch { setState('error') }
  }
  const label = state === 'busy' ? 'Updating…' : state === 'error' ? "Couldn't update · Try again" : updatedLabel(at)
  return (
    <button type="button" className={`updated-line${state === 'busy' ? ' busy' : ''}${state === 'error' ? ' error' : ''} ${className}`}
      onClick={tap} aria-label={state === 'idle' ? `${label}. Tap to refresh` : label}>
      <RefreshCw size={12} strokeWidth={2.4} aria-hidden="true" />
      <span aria-live="polite">{label}</span>
    </button>
  )
}
