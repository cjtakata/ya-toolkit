import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import PersonRow from './PersonRow.jsx'
import { MINISTRY } from '../../ministry.config.js'

// Quick search: a search bar that drops in at the top of the screen with results
// in a modal over the current page. Opened by pulling down at the top of a page
// (usePullToSearch) or ⌘K / Ctrl+K / "/" on a keyboard. onOpenChange(open) tells
// App, which holds background refreshes while search is open.
//
// The layer stays mounted (just invisible) so open() can focus the input in the
// same touch event that asked for it — iOS only raises the keyboard for a focus
// that happens inside a user gesture, not one in a later effect.
//
// Usage: const qs = useRef(); <QuickSearch ref={qs} … />; qs.current.open()

const RECENT_KEY = 'ya_recent_people'
const RECENT_MAX = 6
const RESULT_MAX = 40

function readRecent() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || [] } catch { return [] }
}
function saveRecent(id) {
  try {
    const next = [String(id), ...readRecent().filter(x => x !== String(id))].slice(0, RECENT_MAX)
    localStorage.setItem(RECENT_KEY, JSON.stringify(next))
  } catch { /* storage off: recents just don't stick */ }
}

// Every word typed has to start a word in the name: "ja sm" finds "Jacob Smith".
function matches(name, words) {
  const parts = name.toLowerCase().split(/[\s\-']+/)
  return words.every(w => parts.some(p => p.startsWith(w)))
}

export default forwardRef(function QuickSearch({ people, cardsByPerson = {}, currentUser, onSelect, onOpenChange }, ref) {
  const [open, setOpen]   = useState(false)
  const [query, setQuery] = useState('')
  const [recent, setRecent] = useState(readRecent)
  const [active, setActive] = useState(0)     // keyboard-highlighted row
  const inputRef = useRef(null)
  const layerRef = useRef(null)

  useImperativeHandle(ref, () => ({
    open() {
      layerRef.current?.removeAttribute('inert')   // an inert input can't take focus
      inputRef.current?.focus({ preventScroll: true })
      setQuery(''); setActive(0); setRecent(readRecent()); setOpen(true)
    },
  }), [])

  function close() {
    inputRef.current?.blur()
    setOpen(false)
  }

  function pick(id) {
    saveRecent(id)
    close()
    onSelect(id)
  }

  const results = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) {
      const byId = new Map(people.map(p => [String(p.id), p]))
      return recent.map(id => byId.get(id)).filter(Boolean)
    }
    const archived = MINISTRY.statuses.archived
    return people
      .filter(p => p.name && matches(p.name, words))
      // current people before archived; otherwise keep the list's A–Z order
      .sort((a, b) => (a.status === archived) - (b.status === archived))
      .slice(0, RESULT_MAX)
  }, [people, query, recent])

  useEffect(() => { setActive(0) }, [query])
  const changed = useRef(onOpenChange)
  changed.current = onOpenChange
  useEffect(() => { changed.current?.(open) }, [open])

  // Escape closes; arrows + Enter pick from the list on a keyboard
  function onKeyDown(e) {
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(results.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp')   { e.preventDefault(); setActive(i => Math.max(0, i - 1)) }
    else if (e.key === 'Enter' && results[active]) { e.preventDefault(); pick(results[active].id) }
  }

  const empty = query.trim() === ''
  return (
    <div ref={layerRef} className={`qs-layer${open ? ' shown' : ''}`} aria-hidden={!open} inert={open ? undefined : ''}>
      <div className="qs-backdrop" onClick={close} />
      <div className="qs-panel" role="dialog" aria-modal="true" aria-label="Search people">
        <div className="qs-bar">
          <div className="search-wrap qs-field">
            <Search className="search-icon" size={16} />
            <input ref={inputRef} className="search-input qs-input" type="search" enterKeyHint="search"
              placeholder="Search people" autoComplete="off" autoCorrect="off" spellCheck={false}
              value={query} onChange={e => setQuery(e.target.value)} onKeyDown={onKeyDown} />
            {query && (
              <button className="qs-clear" onClick={() => { setQuery(''); inputRef.current?.focus() }} aria-label="Clear search">
                <X size={14} strokeWidth={2.6} />
              </button>
            )}
          </div>
          <button className="qs-cancel" onClick={close}>Cancel</button>
        </div>
        {(results.length > 0 || !empty) && (
          <div className="qs-results">
            {empty && <div className="qs-label">Recent</div>}
            {results.map((p, i) => (
              <div key={p.id} className={`qs-row${i === active ? ' active' : ''}`} onMouseEnter={() => setActive(i)}>
                <PersonRow person={p} card={cardsByPerson[p.id] || null}
                  onClick={() => pick(p.id)} currentUser={currentUser} />
              </div>
            ))}
            {!empty && results.length === 0 && (
              <div className="qs-none">No one named “{query.trim()}”</div>
            )}
          </div>
        )}
      </div>
    </div>
  )
})
