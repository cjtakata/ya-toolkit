import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import Sheet from './Sheet.jsx'
import Avatar from './Avatar.jsx'
import { dateTitle } from './servicesFormat.js'

// Fill one open spot on a service's Team tab (Services schedulers only).
//   1. Pick: the people on that team who play that position, in three groups:
//      free that night, already on this service, and can't make it (blocked
//      out, or said no to this service). Only free people can be picked.
//   2. Confirm: send the request now (Planning Center asks them to accept or
//      decline), or leave it penciled in for someone to send from Planning
//      Center. Replies go to the team leader. An optional note goes with it.
// Then they show on the team as Waiting (or Not sent), and the page offers Undo.
// Data: GET /api/meta?plan=&team=&position=, POST /api/meta?plan=&schedule=1.

const GROUPS = [
  ['free', 'Free that night'],
  ['on', 'Already on this service'],
  ['out', "Can't make it"],
]
const firstName = name => String(name || '').trim().split(/\s+/)[0] || 'them'

export default function SpotSheet({ spot, plan, onClose, onScheduled }) {
  // Keep the last spot while the sheet slides down.
  const [shown, setShown] = useState(spot)
  useEffect(() => { if (spot) setShown(spot) }, [spot])
  const s = spot || shown

  const [list, setList]       = useState(null)
  const [error, setError]     = useState('')
  const [picked, setPicked]   = useState(null)
  const [sendNow, setSendNow] = useState(true)
  const [note, setNote]       = useState('')
  const [saving, setSaving]   = useState(false)

  const key = spot ? `${spot.teamId}:${spot.position}` : null
  useEffect(() => {
    if (!spot || !plan) return
    let gone = false
    setList(null); setError(''); setPicked(null); setSendNow(true); setNote(''); setSaving(false)
    fetch(`/api/meta?plan=${plan.id}&team=${spot.teamId}&position=${encodeURIComponent(spot.position)}`)
      .then(async r => {
        const data = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(data.error || "Couldn't load the team from Planning Center.")
        if (!gone) setList(data)
      })
      .catch(e => { if (!gone) setError(e.message) })
    return () => { gone = true }
  }, [key, plan?.id])

  const ask = async () => {
    if (!picked || saving) return
    setSaving(true); setError('')
    try {
      const r = await fetch(`/api/meta?plan=${plan.id}&schedule=1`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teamId: list.teamId, position: list.position, personId: picked.personId, sendNow, note: note.trim() }),
      })
      const data = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(data.error || "Couldn't save to Planning Center.")
      await onScheduled(data)
      onClose()
    } catch (e) {
      setError(e.message)
      setSaving(false)
    }
  }

  if (!s) return <Sheet open={false} onClose={onClose} />
  const first = picked ? firstName(picked.name) : ''
  const when = list?.startsAt || plan?.startsAt

  return (
    <Sheet open={!!spot} title={null} tall onClose={onClose}>
      <div className="item-sheet-head" data-sheet-handle>
        {picked
          ? <button className="item-sheet-btn" onClick={() => { setPicked(null); setError('') }} disabled={saving}>Back</button>
          : <span className="item-sheet-btn-space" />}
        <span className="item-sheet-title">{picked ? 'Ask to serve' : `Pick someone for ${s.position}`}</span>
        {picked
          ? <span className="item-sheet-btn-space" />
          : <button className="item-sheet-btn bold" onClick={onClose}>Done</button>}
      </div>
      {error && <div className="home-error item-sheet-error">{error}</div>}

      {picked ? (
        <div className="item-sheet-body">
          <div className="spot-who">
            <Avatar person={{ name: picked.name, avatar: picked.photo }} className="avatar spot-who-avatar" />
            <strong>{picked.name}</strong>
            <span>{list.position} · {list.team}{when ? ` · ${dateTitle(when)}` : ''}</span>
          </div>
          <div className="item-facts">
            <div className="spot-setting">
              <span>
                <span className="spot-setting-name">Send the request now</span>
                <span className="spot-setting-why">{sendNow
                  ? `Emails ${first} the request to accept or decline, and it shows on their Planning Center schedule.`
                  : `Pencils ${first} in. Planning Center holds the request until someone sends it there.`}</span>
              </span>
              <button className={`toggle ${sendNow ? 'on' : 'off'}`} role="switch" aria-checked={sendNow}
                aria-label="Send the request now" onClick={() => setSendNow(v => !v)} disabled={saving} />
            </div>
            {list.respondsTo && (
              <div className="item-fact"><span>Replies go to</span><span>{list.respondsTo.name}</span></div>
            )}
          </div>
          <div>
            <label className="item-label" htmlFor="spot-note">Note (optional)</label>
            <textarea id="spot-note" className="item-field" rows={3} maxLength={1000} value={note}
              placeholder={`Anything ${first} should know`} onChange={e => setNote(e.target.value)} />
          </div>
          <button className="spot-ask" onClick={ask} disabled={saving}>
            {saving ? 'Saving…' : sendNow ? `Ask ${first}` : `Pencil ${first} in`}
          </button>
        </div>
      ) : !list ? (
        !error && <div className="home-empty home-empty-quiet"><div><span>Loading the {s.team || 'team'}…</span></div></div>
      ) : (
        <div className="item-sheet-body">
          <p className="spot-sub">
            {list.team}{when ? ` · ${dateTitle(when)}` : ''}{list.open > 1 ? ` · ${list.open} open` : ''}
          </p>
          {list.wholeTeam && list.people.length > 0 && (
            <p className="item-sub spot-note">Nobody is set up to play {list.position} on the {list.team} in Planning Center, so this shows everyone on the team.</p>
          )}
          {!list.people.length && (
            <div className="home-empty home-empty-quiet"><div><span>Nobody is on the {list.team} in Planning Center yet.</span></div></div>
          )}
          {GROUPS.map(([g, label]) => {
            const people = list.people.filter(p => p.group === g)
            if (!people.length) return null
            return (
              <section key={g}>
                <span className="item-label">{label}</span>
                <div className="item-facts">
                  {people.map(p => {
                    const body = <>
                      <Avatar person={{ name: p.name, avatar: p.photo }} className="avatar team-avatar" />
                      <span className="team-main">
                        <span className="team-name">{p.name}</span>
                        {p.why && <span className="team-pos">{p.why}</span>}
                      </span>
                    </>
                    return g === 'free'
                      ? <button key={p.personId} className="spot-person" onClick={() => { setError(''); setPicked(p) }}>
                          {body}<ChevronRight size={16} className="service-row-chev" aria-hidden="true" />
                        </button>
                      : <div key={p.personId} className={`spot-person spot-off${g === 'out' ? ' spot-out' : ''}`}>{body}</div>
                  })}
                </div>
              </section>
            )
          })}
        </div>
      )}
    </Sheet>
  )
}
