import { useEffect, useMemo, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import PersonRow from './PersonRow.jsx'
import { findPeople } from './findPeople.js'
import { initialsOf } from './Avatar.jsx'
import { MINISTRY } from '../../ministry.config.js'

// Search from the tab bar (TabBar.jsx's round search button). While it's open,
// the tab bar shrinks to one circle (the tab you were on; tap it to go back) and
// the search field takes the bar's place at the bottom of the screen, like
// search in Apple's own apps. Results fill the screen above it.
//
// Keeping the field just above the keyboard: on iPhone the keyboard covers the
// bottom of a home-screen web app rather than shrinking it, and iOS may slide
// the whole page up to show the field. So on phones this layer follows the
// *visible* part of the screen (window.visualViewport): its top and height are
// set to what's visible, so its bottom edge, and the field, sit on top of the
// keyboard wherever iOS has moved things. On wider screens it just fills the
// list area (no on-screen keyboard to dodge).
//
// The input is mounted as soon as search opens, in the same tap, so App.jsx
// can focus it right away: iOS only raises the keyboard for a focus() made
// inside the tap itself (see startFind in App.jsx).

function useVisibleViewport(active) {
  const [vv, setVv] = useState(null)
  useEffect(() => {
    const v = window.visualViewport
    if (!active || !v) return
    let raf = 0
    const read = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => setVv({
        top: v.offsetTop,
        height: v.height,
        keyboard: window.innerHeight - v.height > 120,   // keyboard (not just a toolbar) is up
      }))
    }
    read()
    v.addEventListener('resize', read)
    v.addEventListener('scroll', read)
    return () => { cancelAnimationFrame(raf); v.removeEventListener('resize', read); v.removeEventListener('scroll', read) }
  }, [active])
  return vv
}

export default function SearchLayer({
  open, inputRef, query, onQuery, onClose, people, cardsByPerson, recentIds = [],
  selectedId, onSelect, currentUser, isPhone, backTab, user,
}) {
  const vv = useVisibleViewport(open && isPhone)
  const results = useMemo(
    () => findPeople(people, query, { archived: MINISTRY.statuses.archived }),
    [people, query],
  )
  const recent = useMemo(() => {
    const byId = Object.fromEntries(people.map(p => [String(p.id), p]))
    return recentIds.map(id => byId[id]).filter(Boolean)
  }, [people, recentIds])

  // When search closes, undo any slide-up iOS did for the keyboard.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !open && isPhone && (window.scrollX || window.scrollY)) window.scrollTo(0, 0)
    wasOpen.current = open
  }, [open, isPhone])

  if (!open) return null

  const style = isPhone && vv ? { position: 'fixed', top: vv.top, height: vv.height, bottom: 'auto' } : undefined
  const typing = query.trim().length > 0
  const rows = typing ? results : recent
  const BackIcon = backTab?.Icon

  function pick(id) {
    inputRef.current?.blur()      // drop the keyboard so the person's sheet has the screen
    onSelect(id)
  }
  // Scrolling the results drops the keyboard, as in iOS's own search.
  function onListTouch() {
    if (document.activeElement === inputRef.current) inputRef.current?.blur()
  }

  return (
    <div className={`search-layer${vv?.keyboard ? ' kb-up' : ''}`} style={style} role="dialog" aria-label="Search people">
      <div className="search-results" onTouchMove={onListTouch}>
        <header className="search-head">
          <h1 className="section-title">Search</h1>
          {typing && <span className="section-sub">{results.length === 50 ? '50+' : results.length} {results.length === 1 ? 'person' : 'people'}</span>}
        </header>
        {!typing && recent.length > 0 && <div className="search-cap">Recent</div>}
        {!typing && recent.length === 0 && (
          <div className="empty-state"><Search size={28} /><p>Find anyone in the Toolkit by name or phone number.</p></div>
        )}
        {typing && results.length === 0 && (
          <div className="empty-state"><p>No one matches “{query.trim()}”.</p></div>
        )}
        {rows.map(p => (
          <PersonRow key={p.id} person={p} card={cardsByPerson[p.id] || null}
            selected={String(p.id) === String(selectedId)} onClick={() => pick(p.id)} currentUser={currentUser} />
        ))}
      </div>

      <div className="search-bar">
        <button className="search-back" onClick={onClose} aria-label={`Close search, back to ${backTab?.label || 'Home'}`}>
          {backTab?.avatar
            ? <span className="tabbar-avatar">{user?.avatar ? <img src={user.avatar} alt="" /> : initialsOf(user?.global_name || user?.username || '?')}</span>
            : BackIcon && <BackIcon size={22} strokeWidth={2.4} />}
        </button>
        <label className="search-field">
          <Search size={18} aria-hidden="true" />
          <input ref={inputRef} type="search" enterKeyHint="search" autoComplete="off" autoCorrect="off" spellCheck={false}
            placeholder="Name or phone number" aria-label="Search people by name or phone number"
            value={query} onChange={e => onQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') onClose()
              if (e.key === 'Enter') { e.preventDefault(); if (results.length === 1) pick(results[0].id); else inputRef.current?.blur() }
            }} />
          {query && (
            <button type="button" className="search-clear" aria-label="Clear search"
              onMouseDown={e => e.preventDefault()} onClick={() => { onQuery(''); inputRef.current?.focus() }}>
              <X size={13} strokeWidth={3} />
            </button>
          )}
        </label>
      </div>
    </div>
  )
}
