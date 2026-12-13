import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import Sheet from './Sheet.jsx'
import Avatar from './Avatar.jsx'
import { dateTitle, stampOf } from './servicesFormat.js'

// One person's request to serve, opened by tapping them on a service's Team tab:
// their team and position, their answer (Not sent, Waiting, Confirmed or
// Declined), and a timeline of the request: scheduled (and by whom), sent by
// Planning Center, bumped (schedulers see the latest bump), then answered, or
// a last open step for what it's still waiting on. The request's note and a decline's reason
// show to Services schedulers and the person themselves (the server leaves
// them out for everyone else).
//   Bump (Services schedulers, a sent request still waiting): one more push
//   asking them to answer. At most once every 12 hours per request, not in
//   quiet hours, and only to people with the Toolkit's notifications on.
//   View profile closes this sheet and opens their person sheet.
//   Remove (Services schedulers, a service that hasn't happened): takes them
//   off their spot after a confirm naming who, what and when, and by default
//   leaves the spot open on the team. There's no Undo: ask them again from the
//   open spot.
// Data: the plan's team (GET /api/meta?plan=),
// GET / POST /api/meta?plan=&member=&bump=1 (api/_lib/serveAsks.js), and
// DELETE /api/meta?plan=&member=&remove=1 (removeMember in api/_lib/services.js).

const firstName = name => String(name || '').trim().split(/\s+/)[0] || 'them'
const ANSWER = {
  notsent: ['Not sent yet', 'Penciled in. Planning Center holds the request until someone sends it there.'],
  waiting: ['Waiting for an answer', ''],
  confirmed: ['Confirmed', ''],
  declined: ['Declined', ''],
}
const CHIP = { notsent: 'Not sent', waiting: 'Waiting', confirmed: 'Confirmed', declined: 'Declined' }
const OPEN_AFTER_MS = 320   // let this sheet slide away before the profile opens (never two sheets)

export default function MemberSheet({ member, plan, currentUserId, onClose, onOpenPerson, onRemoved }) {
  // Keep the last person while the sheet slides down.
  const [shown, setShown] = useState(member)
  useEffect(() => { if (member) setShown(member) }, [member])
  const m = member || shown

  const [bump, setBump] = useState(null)       // GET answer: { can, why, message, lastAt, nextAt, by }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [reopen, setReopen] = useState(true)
  const [removing, setRemoving] = useState(false)
  const [removeErr, setRemoveErr] = useState('')

  const status = m ? (m.notSent ? 'notsent' : m.status) : ''
  const me = m && String(m.personId) === String(currentUserId)
  const past = plan?.startsAt && new Date(plan.startsAt) < new Date()
  const canBump = !!(member && plan?.canSchedule && status === 'waiting' && m.personId && !me && !past)
  const canRemove = !!(member && plan?.canSchedule && !past)

  useEffect(() => {
    setBump(null); setBusy(false); setError(''); setDone('')
    setConfirming(false); setReopen(true); setRemoving(false); setRemoveErr('')
    if (!canBump) return
    let gone = false
    fetch(`/api/meta?plan=${plan.id}&member=${member.id}&bump=1`)
      .then(async r => {
        const data = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(data.error || "Couldn't check whether they can be bumped.")
        if (!gone) setBump(data)
      })
      .catch(e => { if (!gone) setError(e.message) })
    return () => { gone = true }
  }, [member?.id, canBump])

  const sendBump = async () => {
    if (busy) return
    setBusy(true); setError('')
    try {
      const r = await fetch(`/api/meta?plan=${plan.id}&member=${member.id}&bump=1`, { method: 'POST' })
      const data = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(data.error || "Couldn't send the bump.")
      setBump({ can: false, why: 'too-soon', lastAt: data.lastAt, nextAt: data.nextAt, by: data.by })
      setDone(data.reached ? `Bumped ${firstName(m.name)}. They got a push asking for an answer.`
        : `Tried to bump ${firstName(m.name)}, but the push didn't reach their phone.`)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (removing) return
    setRemoving(true); setRemoveErr('')
    try {
      const r = await fetch(`/api/meta?plan=${plan.id}&member=${member.id}&remove=1`, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reopen }),
      })
      const data = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(data.error || "Couldn't take them off in Planning Center.")
      onClose()
      await onRemoved?.(data)
    } catch (e) {
      setRemoveErr(e.message)
      setRemoving(false)
    }
  }

  const openProfile = () => {
    const person = plan?.people?.[m.personId]
    const id = m.personId
    onClose()
    setTimeout(() => onOpenPerson(id, person), OPEN_AFTER_MS)
  }

  if (!m) return <Sheet open={false} onClose={onClose} />
  const person = plan?.people?.[m.personId]
  const first = firstName(m.name)
  const answered = status === 'confirmed' || status === 'declined'
  // Oldest first; the last step is where the request stands now.
  const steps = [
    { key: 'asked', label: 'Scheduled', at: m.askedAt, by: m.askedBy },
    status === 'notsent'
      ? { key: 'send', label: ANSWER.notsent[0], sub: ANSWER.notsent[1], open: true }
      : m.sentAt && { key: 'sent', label: 'Request sent', at: m.sentAt, sub: 'Planning Center sent it to them.' },
    bump?.lastAt && { key: 'bump', label: 'Bumped', at: bump.lastAt, by: bump.by },
    answered
      ? { key: 'answer', label: ANSWER[status][0], at: m.answeredAt, tone: status }
      : status === 'waiting' && { key: 'wait', label: ANSWER.waiting[0], open: true },
  ].filter(Boolean)

  return (
    <Sheet open={!!member} title={null} onClose={onClose}>
      <div className="item-sheet-head" data-sheet-handle>
        <span className="item-sheet-btn-space" />
        <span className="item-sheet-title">Request to serve</span>
        <button className="item-sheet-btn bold" onClick={onClose}>Done</button>
      </div>
      <div className="item-sheet-body">
        <div className="spot-who">
          <Avatar person={{ name: m.name, avatar: person?.avatar }} className="avatar spot-who-avatar" />
          <strong>{m.name}</strong>
          <span>{[m.team, m.position].filter(Boolean).join(' · ')}{plan?.startsAt ? ` · ${dateTitle(plan.startsAt)}` : ''}</span>
          <span className={`service-chip chip-${status} member-chip`}>{CHIP[status]}</span>
        </div>

        <ol className="member-timeline" aria-label="Timeline">
          {steps.map((st, i) => (
            <li key={st.key} className={['tl-step', st.open && 'open', i === steps.length - 1 && 'now', st.tone && `tl-${st.tone}`, !st.tone && st.open && `tl-${status}`].filter(Boolean).join(' ')}>
              <span className="tl-dot" aria-hidden="true" />
              <span className="tl-body">
                <span className="tl-label">{st.label}</span>
                {(st.at || st.by) && (
                  <span className="tl-meta">{[st.at && stampOf(st.at), st.by && `by ${st.by}`].filter(Boolean).join(' · ')}</span>
                )}
                {st.sub && <span className="tl-sub">{st.sub}</span>}
              </span>
            </li>
          ))}
        </ol>

        {m.declineReason && (
          <div>
            <span className="item-label">Why they declined</span>
            <div className="item-facts member-text">{m.declineReason}</div>
          </div>
        )}
        {m.note && (
          <div>
            <span className="item-label">Note with the request</span>
            <div className="item-facts member-text">{m.note}</div>
          </div>
        )}

        {canBump && (
          <div className="member-bump">
            {error && <div className="home-error item-sheet-error">{error}</div>}
            {done && <p className="member-done" role="status">{done}</p>}
            <button className="spot-ask" onClick={sendBump} disabled={busy || !bump?.can}>
              {busy ? 'Sending…' : !bump ? 'Checking…' : `Bump ${first}`}
            </button>
            <p className="item-sub">
              {!bump ? '' : bump.can
                ? `Sends ${first} a push asking them to answer.`
                : bump.why === 'too-soon'
                  ? `${bump.lastAt ? `Bumped ${stampOf(bump.lastAt)}${bump.by ? ` by ${firstName(bump.by)}` : ''}. ` : ''}You can bump again ${stampOf(bump.nextAt)}.`
                  : bump.message}
            </p>
          </div>
        )}

        {m.personId && !confirming && (
          <button className="member-profile" onClick={openProfile}>
            <span>View {first}'s profile</span>
            <ChevronRight size={16} className="service-row-chev" aria-hidden="true" />
          </button>
        )}

        {canRemove && !confirming && (
          <button className="member-remove" onClick={() => { setRemoveErr(''); setConfirming(true) }}>
            Remove from {m.position || 'this service'}
          </button>
        )}
        {canRemove && confirming && (
          <div className="member-confirm">
            <p className="member-confirm-text">
              Take {m.name} off {[m.team, m.position].filter(Boolean).join(' · ') || 'this service'}
              {plan?.startsAt ? ` on ${dateTitle(plan.startsAt)}` : ''}? Planning Center removes them from this service, and it may not tell them, so let {first} know yourself. There's no Undo.
            </p>
            <div className="item-facts">
              <div className="spot-setting">
                <span>
                  <span className="spot-setting-name">Leave the spot open</span>
                  <span className="spot-setting-why">{reopen
                    ? `${m.position || 'Their position'} shows as open on the team, so someone else can be asked.`
                    : 'The team ends up with one fewer spot.'}</span>
                </span>
                <button className={`toggle ${reopen ? 'on' : 'off'}`} role="switch" aria-checked={reopen}
                  aria-label="Leave the spot open" onClick={() => setReopen(v => !v)} disabled={removing} />
              </div>
            </div>
            {removeErr && <div className="home-error item-sheet-error">{removeErr}</div>}
            <div className="member-confirm-btns">
              <button className="member-cancel" onClick={() => setConfirming(false)} disabled={removing}>Cancel</button>
              <button className="member-remove-go" onClick={remove} disabled={removing}>
                {removing ? 'Removing…' : `Remove ${first}`}
              </button>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  )
}
