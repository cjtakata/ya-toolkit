import { useEffect, useMemo, useState } from 'react'
import { Minus, Plus, Eye, Trash2 } from 'lucide-react'
import Sheet from './Sheet.jsx'
import { CommentComposer, CommentThreads } from './ServiceComments.jsx'
import { timeOf, minutes } from './servicesFormat.js'

// One service order item in a sheet (tapped on a service's Order tab).
//   Everyone sees its details: when it starts, how long it is, who leads it
//   (the item's "Person" note in Planning Center), its other notes.
//   Services editors (plan.canEdit) get Edit, which turns the same sheet into
//   a short form: title, length, person, notes. Save writes to Planning
//   Center; the page then shows Undo (ServicesTab.jsx). Editors can also add
//   an item below this one (the same form, empty) and delete this one, after
//   a confirm, since Planning Center has no undo for a delete.
//   A new item (item.isNew) opens straight in the form.
// Below the details: the comments about this item, and a box to add one
// (ServiceComments.jsx; they also show on the service's Comments tab).
// Times aren't typed: they follow the order and lengths, so the form says what
// moves when a length changes.

const fieldsOf = it => ({ title: it.title || '', length: it.length || 0, note: it.note || '', person: it.person || '' })

export default function ItemSheet({ item, plan, canEdit, onClose, onSave, onSaved, onDelete, onDeleted, onAddBelow,
  comments = [], commentTargets = [], currentUser, currentUserId, onPostComment, onEditComment, onDeleteComment, onLikeComment }) {
  // Keep the last item while the sheet slides down.
  const [shown, setShown] = useState(item)
  useEffect(() => { if (item) setShown(item) }, [item])
  const it = item || shown

  const [editing, setEditing] = useState(false)
  const [draft, setDraft]     = useState(null)
  const [lenTouched, setLenTouched] = useState(false)
  const [saving, setSaving]   = useState(false)
  const [error, setError]     = useState('')
  const [confirmLeave, setConfirmLeave] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // Fresh each time an item opens (not when it closes, so the sheet doesn't
  // change while it slides down). A new item opens in the form.
  useEffect(() => {
    if (!item) return
    setEditing(!!item.isNew); setDraft(item.isNew ? fieldsOf(item) : null); setLenTouched(!!item.isNew)
    setSaving(false); setError(''); setConfirmLeave(false); setConfirmDelete(false)
  }, [item?.id])
  const isNew = !!it?.isNew

  const before = it ? fieldsOf(it) : null
  const changes = useMemo(() => {
    if (!draft || !before) return {}
    const c = {}
    if (it.type !== 'song' && draft.title.trim() !== before.title.trim()) c.title = draft.title.trim()
    if (lenTouched && draft.length !== before.length) c.length = draft.length
    if (draft.note.trim() !== before.note.trim()) c.note = draft.note.trim()
    if (draft.person.trim() !== before.person.trim()) c.person = draft.person.trim()
    return c
  }, [draft, before?.title, before?.length, before?.note, before?.person, lenTouched, it?.type])
  const dirty = Object.keys(changes).length > 0

  // Who's on this service, for one-tap Person picks.
  const names = useMemo(() => {
    const seen = new Set()
    return (plan?.team || []).filter(m => m.status !== 'declined' && m.name)
      .map(m => m.name).filter(n => !seen.has(n) && seen.add(n)).slice(0, 8)
  }, [plan])

  // What moves when the length changes: the timed items after this one.
  const ripple = useMemo(() => {
    if (!it?.at || !lenTouched || !draft) return ''
    const delta = draft.length - before.length
    if (!delta) return ''
    const timed = (plan?.sections || []).flatMap(s => s.items).filter(x => x.at)
    const last = timed[timed.length - 1]
    const after = timed.filter(x => x.at > it.at || (x.at === it.at && timed.indexOf(x) > timed.indexOf(it)))
    const mins = Math.round(Math.abs(delta) / 60)
    if (!after.length || !mins) return ''
    const end = last && new Date(new Date(last.at).getTime() + (last.length + delta) * 1000).toISOString()
    return `Everything after this moves ${mins} min ${delta > 0 ? 'later' : 'earlier'}${end ? `, and the last item now ends at ${timeOf(end)}` : ''}.`
  }, [it, draft?.length, lenTouched, plan])

  const startEdit = () => { setDraft(fieldsOf(it)); setLenTouched(false); setError(''); setEditing(true) }
  const cancelEdit = () => {
    if (isNew) { onClose(); return }
    setEditing(false); setDraft(null); setError(''); setConfirmLeave(false)
  }
  const tryClose = () => {
    if (editing && dirty && !saving) { setConfirmLeave(true); return }
    onClose()
  }
  const save = async () => {
    if (isNew && !draft.title.trim()) { setError('Give the item a title.'); return }
    if (!dirty) { cancelEdit(); return }
    if ('title' in changes && !changes.title) { setError('Give the item a title.'); return }
    setSaving(true); setError('')
    try {
      const result = await onSave(it, changes, before)
      onSaved(it, changes, before, result)
      onClose()
    } catch (e) {
      setError(e.message)
      setSaving(false)
      // Someone changed it in Planning Center meanwhile: show their version.
      if (e.status === 409) { setEditing(false); setDraft(null) }
    }
  }
  const remove = async () => {
    setSaving(true); setError('')
    try {
      await onDelete(it)
      onDeleted(it)
      onClose()
    } catch (e) {
      setError(e.message)
      setSaving(false)
      setConfirmDelete(false)
    }
  }
  const set = (k, v) => setDraft(d => ({ ...d, [k]: v }))
  const stepLen = by => {
    setLenTouched(true)
    setDraft(d => ({ ...d, length: Math.max(0, Math.min(360, Math.round(d.length / 60) + by)) * 60 }))
  }

  if (!it) return <Sheet open={false} onClose={onClose} />
  const song = it.type === 'song'
  const songDetail = song ? [it.key && `Key of ${it.key}`, it.arrangement].filter(Boolean).join(' · ') : ''

  return (
    <Sheet open={!!item} title={null} onClose={tryClose}>
      <div className="item-sheet-head" data-sheet-handle>
        {editing
          ? <button className="item-sheet-btn" onClick={cancelEdit} disabled={saving}>Cancel</button>
          : <span className="item-sheet-btn-space" />}
        <span className="item-sheet-title">{isNew ? 'New item' : editing ? 'Edit item' : it.title}</span>
        {editing
          ? <button className="item-sheet-btn bold" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
          : canEdit
          ? <button className="item-sheet-btn bold" onClick={startEdit}>Edit</button>
          : <button className="item-sheet-btn bold" onClick={onClose}>Done</button>}
      </div>

      {confirmLeave && (
        <div className="item-sheet-confirm" role="alert">
          <span>{isNew ? 'Discard this new item?' : `Discard your changes to ${it.title}?`}</span>
          <div>
            <button className="item-sheet-btn" onClick={() => setConfirmLeave(false)}>Keep editing</button>
            <button className="item-sheet-btn danger" onClick={() => { cancelEdit(); onClose() }}>Discard</button>
          </div>
        </div>
      )}
      {error && <div className="home-error item-sheet-error">{error}</div>}

      {!editing ? (
        <div className="item-sheet-body">
          {songDetail && <p className="item-sheet-song">{songDetail}</p>}
          <div className="item-facts">
            {it.at && <div className="item-fact"><span>Starts</span><span>{timeOf(it.at)}</span></div>}
            <div className="item-fact"><span>Length</span><span>{minutes(it.length) || 'Not set'}</span></div>
            <div className="item-fact"><span>Person</span><span>{it.person || 'Not set'}</span></div>
            {(it.otherNotes || []).map(n => (
              <div className="item-fact" key={n.category}><span>{n.category}</span><span>{n.content}</span></div>
            ))}
          </div>
          {it.note && (
            <div>
              <span className="item-label">Notes</span>
              <div className="item-note-full">{it.note}</div>
            </div>
          )}
          {canEdit ? (
            confirmDelete ? (
              <div className="item-delete-confirm" role="alert">
                <strong>Delete {it.title} from this service?</strong>
                <span>It comes out of the order in Planning Center too, with its notes and anything attached to it. Planning Center can't bring it back.</span>
                <div>
                  <button className="item-sheet-btn" onClick={() => setConfirmDelete(false)} disabled={saving}>Keep it</button>
                  <button className="item-delete-go" onClick={remove} disabled={saving}>{saving ? 'Deleting…' : 'Delete'}</button>
                </div>
              </div>
            ) : (
              <div className="item-actions">
                <button className="item-action" onClick={() => onAddBelow(it)}><Plus size={17} strokeWidth={2.4} />Add item below</button>
                <button className="item-action danger" onClick={() => { setError(''); setConfirmDelete(true) }}><Trash2 size={16} />Delete item</button>
              </div>
            )
          ) : (
            <p className="item-viewonly"><Eye size={15} />Only Services editors in Planning Center can change the order.</p>
          )}
          {!isNew && onPostComment && (
            <div className="item-comments">
              <span className="item-label">Comments{(() => { const n = comments.filter(c => String(c.itemId) === String(it.id)).length; return n ? ` · ${n}` : '' })()}</span>
              <CommentComposer targets={commentTargets} itemId={it.id} itemTitle={it.title} placeholder={`Comment on ${it.title || 'this item'}…`} onPost={onPostComment} />
              <CommentThreads comments={comments} itemId={it.id} showItem={false} targets={commentTargets}
                currentUser={currentUser} currentUserId={currentUserId}
                onPost={onPostComment} onEdit={onEditComment} onDelete={onDeleteComment} onLike={onLikeComment} />
            </div>
          )}
        </div>
      ) : (
        <div className="item-sheet-body">
          <div>
            <label className="item-label" htmlFor="item-title">Title</label>
            {song
              ? <p className="item-readonly">{it.title}<span>Song titles come from the song library in Planning Center.</span></p>
              : <input id="item-title" className="item-field" value={draft.title} maxLength={200}
                  onChange={e => set('title', e.target.value)} />}
          </div>

          <div>
            <span className="item-label" id="item-len-label">Length</span>
            <div className="item-stepper" role="group" aria-labelledby="item-len-label">
              <button aria-label="One minute shorter" onClick={() => stepLen(-1)} disabled={draft.length <= 0}><Minus size={18} /></button>
              <span className="item-stepper-val">{lenTouched ? (minutes(draft.length) || 'Not set') : (minutes(it.length) || 'Not set')}</span>
              <button aria-label="One minute longer" onClick={() => stepLen(1)}><Plus size={18} /></button>
            </div>
            {isNew
              ? <p className="item-sub">{it.afterTitle ? `It goes right after ${it.afterTitle}. ` : ''}Times follow the order and lengths.</p>
              : ripple
              ? <p className="item-hint">{`Was ${minutes(before.length) || 'not set'}. ${ripple}`}</p>
              : it.at && <p className="item-sub">Starts at {timeOf(it.at)}. Times follow the order and lengths.</p>}
          </div>

          <div>
            <label className="item-label" htmlFor="item-person">Person</label>
            <input id="item-person" className="item-field" value={draft.person} maxLength={500}
              placeholder="Who leads this" onChange={e => set('person', e.target.value)} />
            {names.length > 0 && (
              <div className="item-chips">
                {names.map(n => (
                  <button key={n} className={`item-chip${draft.person.trim() === n ? ' on' : ''}`} onClick={() => set('person', n)}>{n}</button>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="item-label" htmlFor="item-note">Notes</label>
            <textarea id="item-note" className="item-field" rows={5} maxLength={5000} value={draft.note}
              placeholder="What the team should know" onChange={e => set('note', e.target.value)} />
          </div>
        </div>
      )}
    </Sheet>
  )
}
