import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Search, Check } from 'lucide-react'
import Sheet from './Sheet.jsx'
import { minutes } from './servicesFormat.js'
import { placesFor, searchSongs, sameSong, MAX_RESULTS } from './songPick.js'
import { MINISTRY } from '../../ministry.config.js'

// Add a song from the Planning Center song library to a service's order
// (Services editors only). One tall sheet, two steps:
//   1. Find it: with nothing typed, the songs YA sang lately (each with the key
//      and arrangement used last); typing searches the whole library, YA's
//      songs first.
//   2. Set it up, in the same sheet: arrangement, key (YA's last key picked
//      for you) and where it goes (after the last song, unless the sheet was
//      opened from an item's "Add song below"). Add writes it to Planning
//      Center; the page then shows Undo (ServicesTab.jsx).
// Data: GET /api/meta?songs=1, GET /api/meta?song=<id>, POST /api/meta?plan=<id> { song, afterId }.

const TZ = MINISTRY.pco.services?.timeZone || 'America/Los_Angeles'
const dateFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric' })
const shortDay = iso => { try { return iso ? dateFmt.format(new Date(iso)) : '' } catch { return '' } }
const KEEP_MS = 10 * 60_000

let _songs = null   // { at, data } for this visit, so reopening the sheet is instant

async function loadSongs(fresh = false) {
  if (_songs && !fresh && Date.now() - _songs.at < KEEP_MS) return _songs.data
  const r = await fetch(`/api/meta?songs=1${fresh ? '&fresh=1' : ''}`)
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.error || "Couldn't load songs from Planning Center.")
  _songs = { at: Date.now(), data }
  return data
}

const lastLine = s => [s.key && `Key of ${s.key}`, s.arrangement, s.date && shortDay(s.date)].filter(Boolean).join(' · ')

export default function SongSheet({ open, plan, items = [], onClose, onAdd, onAdded }) {
  // Keep what was showing while the sheet slides down.
  const [shown, setShown] = useState(open)
  useEffect(() => { if (open) setShown(open) }, [open])
  const o = open || shown

  const [songs, setSongs]       = useState(_songs?.data || null)
  const [query, setQuery]       = useState('')
  const [picked, setPicked]     = useState(null)    // the song (from recent or the library)
  const [choices, setChoices]   = useState(null)    // its arrangements and keys
  const [arrId, setArrId]       = useState(null)
  const [keyId, setKeyId]       = useState(null)
  const [afterId, setAfterId]   = useState(null)
  const [error, setError]       = useState('')
  const [saving, setSaving]     = useState(false)

  const fromId = o?.afterId ?? null
  const { places, initial } = useMemo(() => placesFor(items, fromId), [items, fromId])

  // Fresh each time the sheet opens.
  useEffect(() => {
    if (!open) return
    let gone = false
    setQuery(''); setPicked(null); setChoices(null); setError(''); setSaving(false)
    setAfterId(initial)
    loadSongs().then(d => { if (!gone) setSongs(d) }).catch(e => { if (!gone) setError(e.message) })
    return () => { gone = true }
  }, [open])

  // Step 2: load the picked song's arrangements and keys.
  useEffect(() => {
    if (!picked) return
    let gone = false
    setChoices(null); setError('')
    fetch(`/api/meta?song=${picked.id}`)
      .then(async r => {
        const data = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(data.error || "Couldn't load this song from Planning Center.")
        if (gone) return
        setChoices(data)
        const arrs = data.arrangements || []
        const lastArr = arrs.find(a => a.id === data.last?.arrangementId)
        const arr = lastArr || arrs[0] || null
        setArrId(arr?.id || null)
        const lastKey = arr?.keys.find(k => k.id === data.last?.keyId)
        setKeyId((lastKey || arr?.keys[0])?.id || null)
      })
      .catch(e => { if (!gone) setError(e.message) })
    return () => { gone = true }
  }, [picked?.id])

  const recent = songs?.recent || []
  const library = songs?.library || []
  const results = useMemo(() => searchSongs(query, recent, library), [query, songs])
  const yaIds = useMemo(() => new Set(recent.map(s => s.id)), [songs])
  const arr = choices?.arrangements.find(a => a.id === arrId) || null
  const inPlan = picked && items.some(it => it.type === 'song' && sameSong(it.title, picked.title))

  const pickArr = a => {
    setArrId(a.id)
    const lastKey = a.keys.find(k => k.id === choices?.last?.keyId)
    setKeyId((lastKey || a.keys[0])?.id || null)
  }
  const back = () => { setPicked(null); setChoices(null); setError('') }
  const add = async () => {
    if (!picked || !choices || saving) return
    setSaving(true); setError('')
    try {
      const result = await onAdd({ songId: picked.id, arrangementId: arr?.id || null, keyId: arr ? keyId : null }, afterId)
      onAdded(picked, result)
      onClose()
    } catch (e) {
      setError(e.message)
      setSaving(false)
    }
  }

  if (!o) return <Sheet open={false} onClose={onClose} />

  const row = s => {
    const ya = s.key !== undefined ? s : recent.find(r => r.id === s.id)
    const line = ya ? lastLine(ya) : s.author
    return (
      <button key={s.id} className="spot-person song-row" onClick={() => { setError(''); setPicked(s) }}>
        <span className="team-main">
          <span className="team-name">{s.title}</span>
          {line && <span className="team-pos">{query.trim() && yaIds.has(s.id) ? <span className="song-ya">YA</span> : null}{line}</span>}
        </span>
        <ChevronRight size={16} className="service-row-chev" aria-hidden="true" />
      </button>
    )
  }

  return (
    <Sheet open={!!open} title={null} tall onClose={onClose}>
      <div className="item-sheet-head" data-sheet-handle>
        {picked
          ? <button className="item-sheet-btn song-back" onClick={back} disabled={saving}><ChevronLeft size={18} />Songs</button>
          : <button className="item-sheet-btn" onClick={onClose}>Cancel</button>}
        <span className="item-sheet-title">{picked ? picked.title : 'Add song'}</span>
        {picked
          ? <button className="item-sheet-btn bold" onClick={add} disabled={saving || !choices}>{saving ? 'Adding…' : 'Add'}</button>
          : <span className="item-sheet-btn-space" />}
      </div>
      {error && <div className="home-error item-sheet-error">{error}</div>}

      {!picked ? (
        <div className="item-sheet-body">
          <label className="song-search">
            <Search size={17} aria-hidden="true" />
            <input type="search" className="item-field" value={query} enterKeyHint="search"
              placeholder={library.length ? `Search ${library.length.toLocaleString('en-US')} songs by title or author` : 'Search songs by title or author'}
              aria-label="Search songs" onChange={e => setQuery(e.target.value)} />
          </label>
          {!songs ? (
            !error && <div className="home-empty home-empty-quiet"><div><span>Loading songs…</span></div></div>
          ) : query.trim() ? (
            results.length ? (
              <section>
                <span className="item-label">{results.length === MAX_RESULTS ? `First ${MAX_RESULTS} matches` : `${results.length} ${results.length === 1 ? 'match' : 'matches'}`}</span>
                <div className="item-facts">{results.map(row)}</div>
              </section>
            ) : (
              <div className="home-empty home-empty-quiet"><div><span>No song in Planning Center matches “{query.trim()}”.</span></div></div>
            )
          ) : recent.length ? (
            <section>
              <span className="item-label">Sung at YA lately</span>
              <div className="item-facts">{recent.map(row)}</div>
            </section>
          ) : (
            <div className="home-empty home-empty-quiet"><div><span>Search the song library to find a song.</span></div></div>
          )}
        </div>
      ) : !choices ? (
        !error && <div className="home-empty home-empty-quiet"><div><span>Loading {picked.title}…</span></div></div>
      ) : (
        <div className="item-sheet-body">
          <p className="spot-sub song-sub">
            {[choices.song.author, choices.last?.date && `YA last sang it ${shortDay(choices.last.date)}${choices.last.key ? ` in ${choices.last.key}` : ''}`].filter(Boolean).join(' · ')}
          </p>
          {inPlan && <p className="item-hint song-dup">{picked.title} is already in this service.</p>}

          <section>
            <span className="item-label">Arrangement</span>
            {choices.arrangements.length ? (
              <div className="item-facts" role="radiogroup" aria-label="Arrangement">
                {choices.arrangements.map(a => (
                  <button key={a.id} className={`spot-person song-option${a.id === arrId ? ' on' : ''}`} role="radio"
                    aria-checked={a.id === arrId} onClick={() => pickArr(a)}>
                    <span className="team-main">
                      <span className="team-name">{a.name}</span>
                      <span className="team-pos">{[minutes(a.length), a.id === choices.last?.arrangementId && 'YA used this last'].filter(Boolean).join(' · ') || 'Length not set'}</span>
                    </span>
                    {a.id === arrId && <Check size={18} className="song-check" aria-hidden="true" />}
                  </button>
                ))}
              </div>
            ) : (
              <p className="item-sub">This song has no arrangements in Planning Center, so it goes in without a key or length.</p>
            )}
          </section>

          {arr && (
            <section>
              <span className="item-label">Key</span>
              {arr.keys.length ? (
                <div className="item-chips" role="radiogroup" aria-label="Key">
                  {arr.keys.map(k => (
                    <button key={k.id} className={`item-chip${k.id === keyId ? ' on' : ''}`} role="radio"
                      aria-checked={k.id === keyId} onClick={() => setKeyId(k.id)}>{k.name}</button>
                  ))}
                  <button className={`item-chip${!keyId ? ' on' : ''}`} role="radio" aria-checked={!keyId}
                    onClick={() => setKeyId(null)}>No key</button>
                </div>
              ) : (
                <p className="item-sub">This arrangement has no keys in Planning Center.</p>
              )}
              {choices.last?.keyId && arr.keys.some(k => k.id === choices.last.keyId) && (
                <p className="item-sub">YA sang it in {arr.keys.find(k => k.id === choices.last.keyId).name} last time.</p>
              )}
            </section>
          )}

          <section>
            <span className="item-label">Where it goes</span>
            <div className="item-chips" role="radiogroup" aria-label="Where it goes">
              {places.map(p => (
                <button key={p.afterId || 'end'} className={`item-chip${p.afterId === afterId ? ' on' : ''}`} role="radio"
                  aria-checked={p.afterId === afterId} onClick={() => setAfterId(p.afterId)}>{p.label}</button>
              ))}
            </div>
          </section>
        </div>
      )}
    </Sheet>
  )
}
