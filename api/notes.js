import { requireAuth, isAdmin } from './_lib/auth.js'
import { pcoFetch, FIELD } from './_lib/pco.js'
import { personHistory } from './_lib/cards.js'
import { visitEvents } from './_lib/visits.js'
import { checkMentions, notifyMentions, recordUnreadMentions, recordCrewNote, pushRecipients } from './_lib/mentions.js'
import { loadLeaders } from './_lib/texting.js'
import { storeReady, kvRead, kvWrite, unreadMentions, markMentionsRead, markPlanRead } from './_lib/push.js'
import { listComments, addComment, editComment, deleteComment, likeComment, purgeServiceComments } from './_lib/serviceComments.js'
import { MINISTRY } from '../ministry.config.js'

// Texting up to 25 leaders one by one can take a few seconds.
export const config = { maxDuration: 30 }

const CATEGORY_NAME = MINISTRY.pco.noteCategory
const NOTE_MAX = 10000
const likesPath = personId => `likes/${personId}.json`

// Resolve the "Young Adults" note category ID by name, cached briefly.
let _catId = null
let _catAt = 0
async function getYANoteCategoryId() {
  if (_catId && Date.now() - _catAt < 10 * 60_000) return _catId
  const { data } = await pcoFetch('/people/v2/note_categories?per_page=100')
  const cat = (data || []).find(c => c.attributes?.name === CATEGORY_NAME)
  if (!cat) throw new Error(`"${CATEGORY_NAME}" note category not found in PCO`)
  _catId = cat.id
  _catAt = Date.now()
  return _catId
}

// POST also takes mentions: [{type:'leader', id} | {type:'crew', key}] (see _lib/mentions.js).

// Notes are authored under the shared API account, so the leader's name is
// embedded as a "[Name] body" prefix. Parse it back out for display.
function parseNote(raw) {
  const text = raw || ''
  const m = text.match(/^\[([^\]]+)\]\s*([\s\S]*)$/)
  const author = m ? m[1] : null
  let body     = m ? m[2] : text
  // Follow-up notes are stored as "[Name] Followed up: …" — detect + strip the marker.
  let followup = false
  const fm = body.match(/^Followed up:\s*([\s\S]*)$/)
  if (fm) { followup = true; body = fm[1] }
  return { author, body, followup }
}

// ── Comments on services (the Comments tab; api/_lib/serviceComments.js) ──
// GET  /api/notes?plan=<id>                          → { comments, canModerate }
// POST { action: 'svc-comment', planId, body, itemId?, itemTitle?, parentId?, mentions? }
//        mentions: [{ type: 'person', id } | { type: 'team', teamId }] → { comment, notified }
// POST { action: 'svc-edit',   planId, commentId, body }    → { comment }   (your own)
// POST { action: 'svc-delete', planId, commentId }          → { deleted: [ids] } (yours; admins any)
// POST { action: 'svc-like',   planId, commentId, like }    → { comment }
// POST { action: 'svc-read',   planId }                     → what's still unread for you
// POST { action: 'svc-purge', confirm? }  admins only: without confirm, counts what a bulk
//        delete would remove; with confirm: 'DELETE ALL SERVICE COMMENTS', deletes it all.
// Returns undefined when the request isn't one of these.
const PURGE_PHRASE = 'DELETE ALL SERVICE COMMENTS'
async function serviceComments(req, res, user) {
  const b = req.body || {}
  const admin = isAdmin(user)
  const isSvc = (req.method === 'GET' && req.query?.plan) || (req.method === 'POST' && /^svc-/.test(String(b.action || '')))
  if (!isSvc) return undefined
  try {
    if (req.method === 'GET') {
      res.setHeader('Cache-Control', 'private, no-store')
      return res.json({ comments: await listComments(String(req.query.plan), user, admin), canModerate: admin })
    }
    if (!/^\d+$/.test(String(b.planId)) && b.action !== 'svc-purge') return res.status(400).json({ error: 'Bad service id' })
    switch (b.action) {
      case 'svc-comment':
        return res.json(await addComment(user, String(b.planId), b))
      case 'svc-edit':
        return res.json({ comment: await editComment(user, String(b.planId), b.commentId, b.body) })
      case 'svc-delete':
        return res.json({ deleted: await deleteComment(user, String(b.planId), b.commentId, admin) })
      case 'svc-like':
        return res.json({ comment: await likeComment(user, String(b.planId), b.commentId, b.like !== false) })
      case 'svc-read':
        return res.json(await markPlanRead(String(user.id), String(b.planId)))
      case 'svc-purge':
        if (!admin) return res.status(403).json({ error: 'Only Toolkit admins can bulk delete comments.' })
        return res.json(await purgeServiceComments({ dryRun: b.confirm !== PURGE_PHRASE }))
      default:
        return res.status(400).json({ error: 'Unknown action' })
    }
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message })
    if (err.message === 'bad plan') return res.status(400).json({ error: 'Bad service id' })
    console.error('service comments error:', err)
    return res.status(500).json({ error: "Couldn't save the comment. Try again." })
  }
}

export default async function handler(req, res) {
  // Viewers may post notes (and @mention individual leaders, not whole crews);
  // every other change stays refused.
  const user = await requireAuth(req, res, { viewerMayPost: true })
  if (!user) return

  try {
    // Comments on services live in the Toolkit's own store, not Planning
    // Center, so they're handled before the notes category lookup.
    const svc = await serviceComments(req, res, user)
    if (svc !== undefined) return svc

    // ── My unread mentions, crew notes and service comments (Home + icon badge) ─
    // GET /api/notes?mentions=1 → [{ kind?, noteId, personId?, planId?, author, quote, at, count? }]
    //   mentions (no kind), crew notes (kind: 'comment'), service comment
    //   mentions/replies ('svc-mention') and new service comments ('svc-comment');
    //   see docs/needs-you.md
    if (req.method === 'GET' && req.query?.mentions) {
      res.setHeader('Cache-Control', 'private, no-store')
      return res.json(await unreadMentions(String(user.id)))
    }

    const catId = await getYANoteCategoryId()

    // ── List notes for a person ───────────────────────────────
    if (req.method === 'GET') {
      const { personId } = req.query
      if (!/^\d+$/.test(String(personId))) {
        return res.status(400).json({ error: 'Invalid person id' })
      }

      const [result, history, visits] = await Promise.all([
        pcoFetch(`/people/v2/people/${personId}/notes?per_page=100&order=-created_at`),
        // Follow-up workflow events (card received, claimed, texted…) for the same feed
        req.query.history ? personHistory(personId).catch(err => { console.error('history:', err.message); return [] }) : [],
        // YA Connect check-ins (kiosk history + their Last Seen date)
        req.query.history ? pcoFetch(`/people/v2/people/${personId}/field_data?where%5Bfield_definition_id%5D=${FIELD.lastSeen}`)
          .then(r => visitEvents(personId, r.data?.[0]?.attributes?.value))
          .catch(err => { console.error('visit history:', err.message); return [] }) : [],
      ])
      const notes = (result.data || [])
        .filter(n => String(n.attributes?.note_category_id) === String(catId))
        .map(n => {
          const { author, body, followup } = parseNote(n.attributes?.note)
          return { id: n.id, kind: 'note', author, body, followup, createdAt: n.attributes?.created_at }
        })
      // Likes live in the app's own private store, one file per person.
      const likes = storeReady() ? ((await kvRead(likesPath(personId)))?.notes || {}) : {}
      for (const n of notes) {
        const by = likes[n.id] || []
        n.likes = by.map(x => x.name)
        n.likedByMe = by.some(x => x.id === String(user.id))
      }

      if (!req.query.history) return res.json(notes)
      const feed = [...notes, ...history, ...visits].map(h => (h.kind === 'note' ? h : { ...h, createdAt: h.at }))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      return res.json(feed)
    }

    // ── Mark my mentions about a guest as read (opened them) ──
    // POST { action: 'read', personId } → what's still unread
    if (req.method === 'POST' && req.body?.action === 'read') {
      if (!/^\d+$/.test(String(req.body.personId))) return res.status(400).json({ error: 'Invalid person id' })
      return res.json(await markMentionsRead(String(user.id), String(req.body.personId)))
    }

    // ── Like / unlike a note ──────────────────────────────────
    // POST { action: 'like', personId, noteId, like: true|false }
    if (req.method === 'POST' && req.body?.action === 'like') {
      const { personId, noteId } = req.body
      if (!/^\d+$/.test(String(personId)) || !/^\d+$/.test(String(noteId))) return res.status(400).json({ error: 'Invalid note' })
      if (!storeReady()) return res.status(503).json({ error: 'Likes aren’t set up yet.' })
      // Only real notes on this person, in the YA category.
      const { data: note } = await pcoFetch(`/people/v2/people/${personId}/notes/${noteId}`).catch(() => ({ data: null }))
      if (!note || String(note.attributes?.note_category_id) !== String(catId)) return res.status(404).json({ error: 'Note not found' })
      const rec = (await kvRead(likesPath(personId))) || { notes: {} }
      const me = { id: String(user.id), name: user.global_name || user.username || 'Leader' }
      const by = (rec.notes[noteId] || []).filter(x => x.id !== me.id)
      if (req.body.like !== false) by.push({ ...me, at: new Date().toISOString() })
      if (by.length) rec.notes[noteId] = by; else delete rec.notes[noteId]
      await kvWrite(likesPath(personId), rec)
      return res.json({ likes: by.map(x => x.name), likedByMe: req.body.like !== false })
    }

    // ── Create a note on a person ─────────────────────────────
    if (req.method === 'POST') {
      const viewer = user.role === 'viewer'
      const { personId, body, mentions, urgent } = req.body || {}
      const followup = !viewer && req.body?.followup
      if (!/^\d+$/.test(String(personId))) {
        return res.status(400).json({ error: 'Invalid person id' })
      }
      const text = String(body || '').trim()
      if (!text) return res.status(400).json({ error: 'Note cannot be empty' })
      if (text.length > NOTE_MAX) {
        return res.status(422).json({ error: `Note too long (max ${NOTE_MAX} characters)` })
      }

      const author   = user.global_name || user.username || 'Leader'
      const noteBody = followup ? `[${author}] Followed up: ${text}` : `[${author}] ${text}`

      const created = await pcoFetch(`/people/v2/people/${personId}/notes`, {
        method: 'POST',
        body: JSON.stringify({
          data: {
            type: 'Note',
            attributes: { note: noteBody },
            relationships: {
              note_category: { data: { type: 'NoteCategory', id: catId } },
            },
          },
        }),
      })

      const n = created.data

      // @mentions → notify the leaders (push; texts via Clearstream or Zapier unless texting is off).
      // The note is already saved; a failed notification only gets logged.
      // Viewers can @mention individual leaders, but not whole crews.
      const allowed = viewer && Array.isArray(mentions) ? mentions.filter(m => m?.type === 'leader') : mentions
      const tagged = await checkMentions(text, allowed, user.id).catch(err => {
        console.error('mention check failed:', err.message)
        return { leaders: [], crews: [] }
      })
      let notified = null
      if (tagged.leaders.length || tagged.crews.length) {
        const mention = {
          noteId:     n.id,
          personId:   String(personId),
          authorId:   String(user.id),
          authorName: author,
          leaderIds:  tagged.leaders.map(l => l.id),
          crews:      tagged.crews.map(c => c.key),
          urgent:     urgent === true,   // "Send now": skip quiet hours (9pm–8am Pacific)
          quote:      text,              // what the leaders' text quotes (the note minus "[Author]")
        }
        // Unread first, so the pushes below already count it in the badge.
        await recordUnreadMentions({ ...mention, noteId: n.id }).catch(err => console.error('unread mention failed:', err.message))
        const r = await notifyMentions(mention)
        notified = { ...r, leaders: tagged.leaders.map(l => l.name), crews: tagged.crews.map(c => c.label) }
      }

      // The guest's crew sees the note under "Needs you" on Home (no push or
      // text). Leaders this note @mentioned already have it as a mention.
      const mentioned = tagged.leaders.length || tagged.crews.length
        ? await loadLeaders().then(ls => pushRecipients(ls, {
            leaderIds: tagged.leaders.map(l => l.id), crews: tagged.crews.map(c => c.key), authorId: String(user.id) }))
            .catch(() => tagged.leaders.map(l => l.id))
        : []
      await recordCrewNote({
        noteId: n.id, personId: String(personId), authorId: String(user.id), authorName: author,
        quote: text, followup: !!followup, mentioned,
      }).catch(err => console.error('crew note failed:', err.message))

      return res.json({
        id:        n.id,
        author,
        body:      text,
        followup:  !!followup,
        createdAt: n.attributes?.created_at,
        notified,
      })
    }

    return res.status(405).json({ error: 'Method not allowed' })

  } catch (err) {
    console.error('notes.js error:', err)
    return res.status(500).json({ error: "Couldn't reach Planning Center notes. Try again." })
  }
}
