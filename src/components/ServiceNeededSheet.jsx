import { useEffect, useState } from 'react'
import { Check, Minus, Plus, Trash2, UserPlus } from 'lucide-react'
import Sheet from './Sheet.jsx'
import { dateTitle } from './servicesFormat.js'

// Open spots on a service's Team tab (Services schedulers only).
//   Add (needed = { add: true }): pick a team, one of its positions and how
//     many, then Open. The spots show on the team as Open, with Add on them.
//     Nobody is asked yet. Opening more of a position that's already open
//     raises its count (Planning Center keeps one per position).
//   Change (needed = an open spot from the plan): change how many are open,
//     Add someone (the fill sheet, ServiceSpotSheet.jsx), or remove them.
// The page shows Undo after each change.
// Data: GET /api/meta?positions=1; POST, PATCH, DELETE /api/meta?plan=&needed=.

const MAX = 20
const sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()
const spots = n => `${n} ${n === 1 ? 'spot' : 'spots'}`

export default function NeededSheet({ needed, plan, onClose, onSave, onFill }) {
  // Keep the last one while the sheet slides down.
  const [shown, setShown] = useState(needed)
  useEffect(() => { if (needed) setShown(needed) }, [needed])
  const n = needed || shown
  const adding = !!n?.add

  const [teams, setTeams]       = useState(null)
  const [teamId, setTeamId]     = useState(null)
  const [posId, setPosId]       = useState(null)
  const [qty, setQty]           = useState(1)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [saving, setSaving]     = useState(false)
  const [error, setError]       = useState('')

  const key = needed ? (needed.add ? 'add' : `spot:${needed.id}`) : null
  useEffect(() => {
    if (!needed) return
    setError(''); setSaving(false); setConfirmRemove(false); setPosId(null)
    setQty(needed.add ? 1 : needed.quantity)
    if (!needed.add) return
    let gone = false
    fetch('/api/meta?positions=1')
      .then(async r => {
        const data = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(data.error || "Couldn't load the teams from Planning Center.")
        if (gone) return
        const list = (data.teams || []).filter(t => !t.split)
        setTeams(list)
        // Start on the first team with an open spot or someone on this
        // service, so the usual pick is one tap away.
        const onPlan = new Set([...(plan?.team || []).map(m => String(m.teamId)), ...(plan?.needed || []).map(x => String(x.teamId))])
        setTeamId(t => (t && list.some(x => x.id === t)) ? t : (list.find(x => onPlan.has(x.id)) || list[0])?.id || null)
      })
      .catch(e => { if (!gone) setError(e.message) })
    return () => { gone = true }
  }, [key])

  if (!n) return <Sheet open={false} onClose={onClose} />

  const when = plan?.startsAt
  const go = async (action, body) => {
    if (saving) return
    setSaving(true); setError('')
    try {
      await onSave(action, body)
      onClose()
    } catch (e) {
      setError(e.message)
      setSaving(false)
    }
  }

  // ── Add ──
  if (adding) {
    const team = teams?.find(t => t.id === teamId)
    const pos = team?.positions.find(p => p.id === posId)
    const onThis = p => (plan?.team || []).filter(m => String(m.teamId) === team.id && sameName(m.position, p.name) && m.status !== 'declined')
    const openNow = p => (plan?.needed || []).find(x => String(x.teamId) === team.id && sameName(x.position, p.name))?.quantity || 0
    return (
      <Sheet open={!!needed} title={null} tall onClose={onClose}>
        <div className="item-sheet-head" data-sheet-handle>
          <button className="item-sheet-btn" onClick={onClose} disabled={saving}>Cancel</button>
          <span className="item-sheet-title">Add a needed position</span>
          <span className="item-sheet-btn-space" />
        </div>
        {error && <div className="home-error item-sheet-error">{error}</div>}
        {!teams ? (
          !error && <div className="home-empty home-empty-quiet"><div><span>Loading the teams…</span></div></div>
        ) : !teams.length ? (
          <div className="home-empty home-empty-quiet"><div><span>This service type has no teams in Planning Center yet.</span></div></div>
        ) : (
          <div className="item-sheet-body">
            {when && <p className="spot-sub">{dateTitle(when)}</p>}
            <div>
              <span className="item-label" id="needed-team">Team</span>
              <div className="item-chips needed-teams" role="radiogroup" aria-labelledby="needed-team">
                {teams.map(t => (
                  <button key={t.id} role="radio" aria-checked={t.id === teamId}
                    className={`item-chip${t.id === teamId ? ' on' : ''}`}
                    onClick={() => { setTeamId(t.id); setPosId(null); setError('') }} disabled={saving}>{t.name}</button>
                ))}
              </div>
            </div>
            {team && (
              <div>
                <span className="item-label" id="needed-pos">Position</span>
                <div className="item-facts" role="radiogroup" aria-labelledby="needed-pos">
                  {team.positions.map(p => {
                    const on = onThis(p)
                    const open = openNow(p)
                    const sub = [
                      on.length && on.map(m => m.status === 'confirmed' ? m.name : `${m.name}, waiting`).join(' · '),
                      open && `${open} already open`,
                    ].filter(Boolean)
                    const picked = p.id === posId
                    return (
                      <button key={p.id} role="radio" aria-checked={picked} disabled={saving}
                        className={`spot-person needed-pos${picked ? ' picked' : ''}`} onClick={() => { setPosId(p.id); setError('') }}>
                        <span className={`needed-radio${picked ? ' on' : ''}`} aria-hidden="true">{picked && <Check size={13} strokeWidth={3} />}</span>
                        <span className="team-main">
                          <span className="team-name">{p.name}</span>
                          {sub.map((s, i) => <span key={i} className={`team-pos${open && i === sub.length - 1 ? ' needed-open' : ''}`}>{s}</span>)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
            <div>
              <span className="item-label" id="needed-qty">How many</span>
              <Stepper value={qty} min={1} onChange={setQty} labelledBy="needed-qty" disabled={saving} />
              {pos && openNow(pos) > 0 && (
                <p className="item-sub">{pos.name} already has {spots(openNow(pos))} open. This makes it {Math.min(openNow(pos) + qty, MAX)}.</p>
              )}
            </div>
            <button className="spot-ask" disabled={!pos || saving}
              onClick={() => go('open', { teamId: team.id, positionId: pos.id, quantity: qty })}>
              {saving ? 'Opening…' : pos ? `Open ${qty === 1 ? '1' : qty} ${pos.name} ${qty === 1 ? 'spot' : 'spots'}` : 'Pick a position'}
            </button>
            <p className="item-sub needed-note">It shows on the team as open. Nobody is asked until someone taps Add on it.</p>
          </div>
        )}
      </Sheet>
    )
  }

  // ── Change ──
  const changed = qty !== n.quantity
  return (
    <Sheet open={!!needed} title={null} onClose={onClose}>
      <div className="item-sheet-head" data-sheet-handle>
        {changed
          ? <button className="item-sheet-btn" onClick={() => { setQty(n.quantity); setError('') }} disabled={saving}>Cancel</button>
          : <span className="item-sheet-btn-space" />}
        <span className="item-sheet-title">{n.position}</span>
        {changed
          ? <button className="item-sheet-btn bold" onClick={() => go('count', { spot: n, quantity: qty })} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
          : <button className="item-sheet-btn bold" onClick={onClose}>Done</button>}
      </div>
      {error && <div className="home-error item-sheet-error">{error}</div>}
      <div className="item-sheet-body">
        <p className="spot-sub">{[n.team, when && dateTitle(when)].filter(Boolean).join(' · ')}</p>
        <div>
          <span className="item-label" id="needed-count">Open spots</span>
          <Stepper value={qty} min={1} onChange={setQty} labelledBy="needed-count" disabled={saving} />
          {changed && <p className="item-hint">Was {n.quantity}. Tap Save to change it in Planning Center.</p>}
        </div>
        {confirmRemove ? (
          <div className="item-delete-confirm" role="alert">
            <strong>Remove the open {n.position} {n.quantity === 1 ? 'spot' : 'spots'}?</strong>
            <span>The {n.team || 'team'} won't need {n.quantity === 1 ? 'a' : n.quantity} {n.position} for this service anymore. Nobody who's already on it changes.</span>
            <div>
              <button className="item-sheet-btn" onClick={() => setConfirmRemove(false)} disabled={saving}>Keep</button>
              <button className="item-delete-go" onClick={() => go('count', { spot: n, quantity: 0 })} disabled={saving}>{saving ? 'Removing…' : 'Remove'}</button>
            </div>
          </div>
        ) : !changed && (
          <div className="item-actions">
            {n.teamId && <button className="item-action" onClick={() => onFill(n)}><UserPlus size={17} />Add someone</button>}
            <button className="item-action danger" onClick={() => { setError(''); setConfirmRemove(true) }}>
              <Trash2 size={16} />Remove {n.quantity === 1 ? 'this spot' : 'these spots'}
            </button>
          </div>
        )}
      </div>
    </Sheet>
  )
}

function Stepper({ value, min, onChange, labelledBy, disabled }) {
  return (
    <div className="item-stepper" role="group" aria-labelledby={labelledBy}>
      <button aria-label="One fewer" onClick={() => onChange(Math.max(min, value - 1))} disabled={disabled || value <= min}><Minus size={18} /></button>
      <span className="item-stepper-val" aria-live="polite">{value}</span>
      <button aria-label="One more" onClick={() => onChange(Math.min(MAX, value + 1))} disabled={disabled || value >= MAX}><Plus size={18} /></button>
    </div>
  )
}
