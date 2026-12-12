import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ThumbsUp, RefreshCw, MessagesSquare } from 'lucide-react'
import { initialsOf } from './Avatar.jsx'
import { activeQuery, matchTargets, splitMentions } from './mentions.js'
import { commentMentions, threadsOf, likersLine } from './serviceComments.js'
import { timeAgo } from './cardMeta.js'

// Comments on a service: the Comments tab on its page, and the comments
// about one order item in that item's sheet (ServiceItemSheet.jsx).
//   A comment is about the whole service or one item ("About" picker).
//   @mention a team on this service, anyone on it, or any leader (the list
//   comes from serviceComments.js commentTargets). They get a push and a row
//   on Home; everyone else on the service sees "New comments" on Home.
//   One level of replies. Like, edit or delete your own; admins can delete any.
// Saved in the Toolkit only, not Planning Center (api/_lib/serviceComments.js).

const PALETTE = ['#6366f1', '#0ea5e9', '#ec4899', '#f59e0b', '#10b981', '#8b5cf6', '#14b8a6', '#f97316']
function authorColor(name = 'Leader') {
  let hash = 0
  for (const c of name) hash = (hash << 5) - hash + c.charCodeAt(0)
  return PALETTE[Math.abs(hash) % PALETTE.length]
}
const listJoin = xs => (xs.length <= 1 ? (xs[0] || '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

// The box to write a comment or a reply, with @mentions.
//   items: order items for the "About" picker (left out: no picker)
//   itemId: a fixed item (the item sheet), or null for the whole service
export function CommentComposer({ targets = [], items = null, itemId = null, itemTitle = '', placeholder = 'Add a comment…', autoFocus = false, onPost, onCancel }) {
  const [text, setText] = useState('')
  const [picked, setPicked] = useState([])
  const [mq, setMq] = useState(null)
  const [mIndex, setMIndex] = useState(0)
  const [about, setAbout] = useState('')
  const [posting, setPosting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const ref = useRef(null)
  const caret = useRef(null)
  const noticeTimer = useRef(null)
  useEffect(() => () => clearTimeout(noticeTimer.current), [])
  useEffect(() => { if (autoFocus) ref.current?.focus() }, [autoFocus])
  useLayoutEffect(() => {
    if (ref.current && caret.current != null) {
      ref.current.focus()
      ref.current.setSelectionRange(caret.current, caret.current)
      caret.current = null
    }
  }, [text])
  const suggestions = mq ? matchTargets(targets, mq.query) : []

  const onChange = e => { setText(e.target.value); setMq(activeQuery(e.target.value, e.target.selectionStart)); setMIndex(0) }
  const pick = t => {
    const at = ref.current ? ref.current.selectionStart : text.length
    const insert = `@${t.label} `
    caret.current = mq.start + insert.length
    setText(text.slice(0, mq.start) + insert + text.slice(at))
    setPicked(p => [...p, t])
    setMq(null)
  }
  const onKeyDown = e => {
    if (!mq || !suggestions.length) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setMIndex(i => (i + 1) % suggestions.length) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setMIndex(i => (i - 1 + suggestions.length) % suggestions.length) }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(suggestions[mIndex]) }
    else if (e.key === 'Escape') { e.preventDefault(); setMq(null) }
  }
  const post = async () => {
    const body = text.trim()
    if (!body || posting) return
    setPosting(true); setError('')
    const chosen = items ? (items.find(i => i.id === about) || null) : null
    try {
      const r = await onPost({
        body, mentions: commentMentions(body, picked),
        itemId: items ? (chosen?.id || null) : itemId,
        itemTitle: items ? (chosen?.title || '') : itemTitle,
      })
      setText(''); setPicked([]); setMq(null); setAbout('')
      const who = [...(r?.notified?.people || []), ...(r?.notified?.teams || [])]
      if (r?.notified?.replied && !who.includes(r.notified.replied)) who.push(r.notified.replied)
      if (who.length) {
        setNotice(`Let ${listJoin(who.map(w => w.split(' ')[0]))} know`)
        clearTimeout(noticeTimer.current)
        noticeTimer.current = setTimeout(() => setNotice(''), 4000)
      }
    } catch (e) {
      setError(e.message)
    } finally {
      setPosting(false)
    }
  }

  return (
    <div className="svc-compose">
      {items && items.length > 0 && (
        <label className="svc-about">
          <span>About</span>
          <select value={about} onChange={e => setAbout(e.target.value)}>
            <option value="">The whole service</option>
            {items.map(i => <option key={i.id} value={i.id}>{i.title || 'Untitled item'}</option>)}
          </select>
        </label>
      )}
      <div className="note-compose">
        <textarea ref={ref} className="note-compose-input" placeholder={placeholder} value={text} maxLength={2000}
          onChange={onChange} onKeyDown={onKeyDown} onBlur={() => setTimeout(() => setMq(null), 150)}
          aria-label={placeholder} aria-autocomplete="list" aria-expanded={suggestions.length > 0} />
        {suggestions.length > 0 && (
          <ul className="mention-menu" role="listbox">
            {suggestions.map((t, i) => (
              <li key={t.type + (t.id || t.teamId)} role="option" aria-selected={i === mIndex}
                className={`mention-option${i === mIndex ? ' active' : ''}`}
                onMouseDown={e => { e.preventDefault(); pick(t) }}>
                <span className="mention-option-label">@{t.label}</span>
                <span className="mention-option-sub">{t.sub}</span>
              </li>
            ))}
          </ul>
        )}
        <button className="note-compose-btn" onClick={post} disabled={posting || !text.trim()}>{posting ? '…' : 'Post'}</button>
      </div>
      {onCancel && <button className="svc-compose-cancel" onClick={onCancel} disabled={posting}>Cancel</button>}
      {error && <p className="svc-compose-error" role="alert">{error}</p>}
      {notice && <p className="mention-notice svc-compose-notice">{notice}</p>}
    </div>
  )
}

// One comment.
function CommentItem({ c, currentUser, currentUserId, showItem, onOpenItem, onReply, onEdit, onDelete, onLike }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const targets = (c.mentions || []).map(m => ({ type: m.type, id: m.id, label: m.label }))
  const save = async () => {
    const body = draft.trim()
    if (!body) return
    setBusy(true); setError('')
    try { await onEdit(c, body); setEditing(false) } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const remove = async () => {
    setBusy(true); setError('')
    try { await onDelete(c) } catch (e) { setError(e.message); setBusy(false); setConfirm(false) }
  }
  const likes = c.likes || []
  return (
    <div className={`svc-comment${c.parentId ? ' svc-reply' : ''}`}>
      <span className="hist-icon hist-icon-author svc-comment-avatar" style={{ background: authorColor(c.author) }} aria-hidden="true">
        {initialsOf(c.author || 'Leader')}
      </span>
      <div className="svc-comment-main">
        <div className="svc-comment-head">
          <strong>{c.mine ? 'You' : c.author}</strong>
          <span className="svc-comment-time">{timeAgo(c.createdAt)}{c.editedAt ? ' · edited' : ''}</span>
        </div>
        {showItem && c.itemTitle && !c.parentId && (
          <button className="svc-comment-item" onClick={() => onOpenItem?.(c.itemId)}>About {c.itemTitle}</button>
        )}
        {editing ? (
          <div className="svc-edit">
            <textarea className="note-compose-input" value={draft} maxLength={2000} autoFocus
              onChange={e => setDraft(e.target.value)} aria-label="Edit your comment" />
            <div className="svc-edit-actions">
              <button className="item-sheet-btn" onClick={() => setEditing(false)} disabled={busy}>Cancel</button>
              <button className="item-sheet-btn bold" onClick={save} disabled={busy || !draft.trim()}>{busy ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        ) : (
          <p className="svc-comment-body">
            {splitMentions(c.body, targets).map((part, i) => part.target
              ? <span key={i} className={`mention${part.target.type === 'person' && String(part.target.id) === String(currentUserId) ? ' mention-me' : ''}`}>{part.text}</span>
              : part.text)}
          </p>
        )}
        {likes.length > 0 && <span className="note-likers">Liked by {likersLine(likes, currentUser)}</span>}
        {confirm ? (
          <div className="svc-delete-confirm" role="alert">
            <span>{c.replies?.length ? `Delete this comment and its ${c.replies.length === 1 ? 'reply' : `${c.replies.length} replies`}?` : 'Delete this comment?'}</span>
            <button className="item-sheet-btn" onClick={() => setConfirm(false)} disabled={busy}>Keep it</button>
            <button className="item-sheet-btn danger" onClick={remove} disabled={busy}>{busy ? 'Deleting…' : 'Delete'}</button>
          </div>
        ) : !editing && (
          <div className="svc-comment-actions">
            <button className={`like-btn${c.likedByMe ? ' liked' : ''}`} onClick={() => onLike(c)}
              aria-pressed={!!c.likedByMe} aria-label={c.likedByMe ? 'Unlike' : 'Like'}>
              <ThumbsUp size={14} fill={c.likedByMe ? 'currentColor' : 'none'} />{likes.length > 0 && <span>{likes.length}</span>}
            </button>
            {onReply && <button className="svc-comment-act" onClick={onReply}>Reply</button>}
            {c.mine && <button className="svc-comment-act" onClick={() => { setDraft(c.body); setError(''); setEditing(true) }}>Edit</button>}
            {c.canDelete && <button className="svc-comment-act" onClick={() => { setError(''); setConfirm(true) }}>Delete</button>}
          </div>
        )}
        {error && <p className="svc-compose-error" role="alert">{error}</p>}
      </div>
    </div>
  )
}

// Threads with their replies, and a reply box under the one being answered.
export function CommentThreads({ comments, itemId = null, showItem = true, targets, currentUser, currentUserId, onPost, onEdit, onDelete, onLike, onOpenItem }) {
  const [replyTo, setReplyTo] = useState(null)
  const threads = threadsOf(comments, itemId)
  const props = { currentUser, currentUserId, showItem, onOpenItem, onEdit, onDelete, onLike }
  return (
    <div className="svc-threads">
      {threads.map(t => (
        <div className="svc-thread" key={t.id}>
          <CommentItem c={t} {...props} onReply={() => setReplyTo(t.id)} />
          {t.replies.map(r => <CommentItem key={r.id} c={r} {...props} onReply={() => setReplyTo(t.id)} />)}
          {replyTo === t.id && (
            <div className="svc-reply-box">
              <CommentComposer targets={targets} itemId={t.itemId || null} autoFocus
                placeholder={`Reply to ${t.mine ? 'your comment' : t.author.split(' ')[0]}…`}
                onPost={async p => { const r = await onPost({ ...p, parentId: t.id }); setReplyTo(null); return r }}
                onCancel={() => setReplyTo(null)} />
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

// The Comments tab on a service's page.
export default function CommentsView({ comments, error, onRetry, targets, items, currentUser, currentUserId, onPost, onEdit, onDelete, onLike, onOpenItem }) {
  if (error && !comments) {
    return (
      <div className="home-error">
        {error}
        <button className="home-link" onClick={onRetry}><RefreshCw size={13} /> Try again</button>
      </div>
    )
  }
  return (
    <div className="svc-comments">
      <CommentComposer targets={targets} items={items} onPost={onPost} />
      {!comments ? (
        <div className="home-empty home-empty-quiet"><div><span>Loading comments…</span></div></div>
      ) : comments.length === 0 ? (
        <div className="home-empty home-empty-quiet">
          <MessagesSquare size={18} />
          <div><span>No comments yet. Ask a question about the service, or @mention someone on the team.</span></div>
        </div>
      ) : (
        <CommentThreads comments={comments} targets={targets} currentUser={currentUser} currentUserId={currentUserId}
          onPost={onPost} onEdit={onEdit} onDelete={onDelete} onLike={onLike} onOpenItem={onOpenItem} />
      )}
      <p className="svc-comments-foot">Comments stay in the Toolkit. They aren't added to Planning Center.</p>
    </div>
  )
}
