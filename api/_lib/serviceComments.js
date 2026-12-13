// Comments on YA services: the Comments tab on a service's page.
//
// Kept only in the Toolkit's own private Blob store, never in Planning
// Center (its plan and item notes have no threads, replies, likes or
// mentions). Each comment shows the signed-in leader's real name.
//
// Every record carries a type ('service-comment', and the files around them
// 'service-comments', 'service-comments-index', 'service-comments-seen',
// 'service-comments-counts'), and
// everything sits under one prefix, service-comments/, so all of it can be
// found and deleted at once: purgeServiceComments() below, or delete that
// prefix in the Vercel Blob store. Layout and unread rules: api/_lib/push.js
// ("Service comments") and docs/service-comments.md.
//
// A comment is about the whole service, or tagged to one item in its order.
// One level of replies. Anyone signed in can read, comment, reply and like;
// you can edit or delete your own, and Toolkit admins can delete any.
//
// Who hears about it:
//   @someone (a leader, or anyone on this service's team): a push now, and a
//     "Mentioned you" row on Home
//   @Team (a team on this service, e.g. @Band): the same, for everyone
//     scheduled on that team who hasn't declined (leaders only, not viewers)
//   a reply: a push to the person who wrote the comment it answers
//   everyone else scheduled on the service: no push; a "New comments" row on
//     Home and a count on the tab, until they open the Comments tab
// No texts.
import { planBasics, planRoster } from './services.js'
import { loadLeaders } from './texting.js'
import { dayOf } from './serveAsks.js'
import {
  storeReady, kvRead, kvWrite, kvList, kvDelete, pushTo, badgeContext, addUnreadMention,
  startLog, saveLog, readServiceIndex, writeServiceIndex,
  SERVICE_COMMENT_TYPE, SERVICE_COMMENTS_PREFIX, COMMENT_DAYS,
} from './push.js'

export const BODY_MAX = 2000
export const MAX_MENTIONS = 5
const MAX_PER_PLAN = 500
const RECENT_PER_PLAN = 40
export const planPath = planId => `${SERVICE_COMMENTS_PREFIX}plans/${planId}.json`
export const COUNTS_PATH = `${SERVICE_COMMENTS_PREFIX}counts.json`
const ID = /^\d+$/

const shortQuote = text => {
  const q = String(text || '').replace(/\s+/g, ' ').trim()
  return q.length > 140 ? q.slice(0, 137).trimEnd() + '...' : q
}
const first = name => String(name || '').trim().split(/\s+/)[0] || 'Someone'
const nameOf = user => user.global_name || user.username || 'Leader'
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

export async function readThread(planId) {
  if (!storeReady()) return { type: 'service-comments', planId: String(planId), comments: [] }
  const t = await kvRead(planPath(planId))
  return { type: 'service-comments', planId: String(planId), comments: Array.isArray(t?.comments) ? t.comments : [] }
}
const saveThread = (planId, thread) => kvWrite(planPath(planId), { ...thread, type: 'service-comments', planId: String(planId) })

// How many comments (replies included) each service has, for the count on
// its row in the Services list. One small file, read once for the whole list:
//   service-comments/counts.json  { type: 'service-comments-counts', plans: { <planId>: n } }
// Each save writes that service's full count (not +1), so a missed write puts
// itself right on the next comment. If the file is missing (comments from
// before it existed, or after a bulk delete), it's rebuilt from the threads.
const COUNTS_MS = 20_000
let _counts = null   // { at, plans }
export async function commentCounts(fresh = false) {
  if (!storeReady()) return {}
  if (!fresh && _counts && Date.now() - _counts.at < COUNTS_MS) return _counts.plans
  let plans = (await kvRead(COUNTS_PATH))?.plans
  if (!plans) {
    plans = {}
    for (const p of await kvList(`${SERVICE_COMMENTS_PREFIX}plans/`)) {
      const t = await kvRead(p)
      const n = (t?.comments || []).filter(c => c.type === SERVICE_COMMENT_TYPE).length
      if (t?.planId && n) plans[String(t.planId)] = n
    }
    await kvWrite(COUNTS_PATH, { type: 'service-comments-counts', plans })
  }
  _counts = { at: Date.now(), plans }
  return plans
}
async function setCommentCount(planId, n) {
  const plans = { ...(await commentCounts(true)) }
  if (n > 0) plans[String(planId)] = n
  else delete plans[String(planId)]
  await kvWrite(COUNTS_PATH, { type: 'service-comments-counts', plans })
  _counts = { at: Date.now(), plans }
}
export function __resetCommentCounts() { _counts = null }

// What the app gets for one comment.
export function shapeComment(c, user, admin = false) {
  const me = String(user?.id || '')
  return {
    id: c.id, authorId: c.authorId, author: c.author, body: c.body,
    itemId: c.itemId || null, itemTitle: c.itemTitle || '', parentId: c.parentId || null,
    mentions: (c.mentions || []).map(m => ({ type: m.type, id: m.id, teamId: m.teamId, label: m.label })),
    likes: (c.likes || []).map(l => l.name), likedByMe: (c.likes || []).some(l => l.id === me),
    createdAt: c.createdAt, editedAt: c.editedAt || null,
    mine: c.authorId === me, canDelete: c.authorId === me || !!admin,
  }
}

export async function listComments(planId, user, admin = false) {
  if (!ID.test(String(planId))) throw new Error('bad plan')
  const { comments } = await readThread(planId)
  return comments.map(c => shapeComment(c, user, admin))
}

// Keep only mentions that are real and still in the text.
//   raw: [{ type: 'person', id } | { type: 'team', teamId }] from the app
//   people: leaders, plus anyone scheduled on this service who hasn't declined
//   teams: the teams on this service (not for viewers)
// → { people: [{ id, name }], teams: [{ teamId, label, ids }] }
export function checkServiceMentions(text, raw, { authorId, leaders = [], roster = [], viewer = false }) {
  const list = Array.isArray(raw) ? raw.slice(0, MAX_MENTIONS * 2) : []
  const going = roster.filter(m => m.status !== 'declined' && m.personId)
  const people = [], teams = []
  const seen = new Set()
  for (const m of list) {
    if (people.length + teams.length >= MAX_MENTIONS) break
    if (m?.type === 'person' && ID.test(String(m.id))) {
      const id = String(m.id)
      if (seen.has(`p:${id}`) || id === String(authorId)) continue
      seen.add(`p:${id}`)
      const name = leaders.find(l => l.id === id)?.name || going.find(x => String(x.personId) === id)?.name
      if (name && text.includes(`@${name}`)) people.push({ id, name })
    } else if (m?.type === 'team' && !viewer && ID.test(String(m.teamId))) {
      const teamId = String(m.teamId)
      if (seen.has(`t:${teamId}`)) continue
      seen.add(`t:${teamId}`)
      const members = going.filter(x => String(x.teamId) === teamId)
      const label = members[0]?.team || roster.find(x => String(x.teamId) === teamId)?.team
      if (!label || !text.includes(`@${label}`)) continue
      teams.push({ teamId, label, ids: [...new Set(members.map(x => String(x.personId)))].filter(id => id !== String(authorId)) })
    }
  }
  return { people, teams }
}

// Who gets a mention or reply entry and push, and how it's worded for them.
// Direct mention beats a team mention, which beats a reply. Never the author.
// → Map(pcoId → { via: 'you' | teamLabel, reply: bool })
export function commentRecipients({ authorId, tagged, replyTo = null }) {
  const out = new Map()
  for (const p of tagged.people) out.set(p.id, { via: 'you', reply: false })
  for (const t of tagged.teams) for (const id of t.ids) if (!out.has(id)) out.set(id, { via: t.label, reply: false })
  if (replyTo && !out.has(String(replyTo))) out.set(String(replyTo), { via: null, reply: true })
  out.delete(String(authorId))
  return out
}

// "New comments" go to everyone scheduled who hasn't declined, except the
// author and anyone this comment already reached with a mention or reply.
export function commentAudience(roster, { authorId, notified = [] }) {
  const skip = new Set([String(authorId), ...notified.map(String)])
  return [...new Set(roster.filter(m => m.status !== 'declined' && m.personId).map(m => String(m.personId)))]
    .filter(id => !skip.has(id))
}

function pushWording({ author, service, via, reply, quote }) {
  const who = first(author)
  return {
    title: reply ? `${who} replied to you` : via === 'you' ? `${who} mentioned you` : `${who} mentioned ${via}`,
    body: `on ${service}: "${shortQuote(quote)}"`,
  }
}

async function updateIndex(planId, { service, startsAt }, change, now = Date.now()) {
  const index = await readServiceIndex(true)
  const plans = { ...(index.plans || {}) }
  const p = plans[planId] || { service, startsAt, recent: [] }
  p.service = service || p.service
  p.startsAt = startsAt || p.startsAt
  p.recent = change(p.recent || []).slice(0, RECENT_PER_PLAN)
  plans[planId] = p
  // Drop services with nothing recent enough to show as new.
  for (const [id, x] of Object.entries(plans)) {
    const last = Math.max(0, ...(x.recent || []).map(r => Date.parse(r.at) || 0))
    if (!x.recent?.length || now - last > COMMENT_DAYS * 86_400_000) delete plans[id]
  }
  await writeServiceIndex({ plans })
}

// input: { body, itemId?, itemTitle?, parentId?, mentions? }
// → { comment, notified: { people: [names], teams: [labels], replied: name|null } }
export async function addComment(user, planId, input = {}, deps = {}) {
  const d = { planBasics, planRoster, loadLeaders, pushTo, badgeContext, ...deps }
  if (!storeReady()) throw Object.assign(new Error('Comments aren’t set up yet.'), { status: 503 })
  if (!ID.test(String(planId))) throw Object.assign(new Error('Bad service id'), { status: 400 })
  const text = String(input.body || '').trim()
  if (!text) throw Object.assign(new Error('Comment cannot be empty'), { status: 400 })
  if (text.length > BODY_MAX) throw Object.assign(new Error(`Comment too long (max ${BODY_MAX} characters)`), { status: 422 })
  const itemId = input.itemId != null && input.itemId !== '' ? String(input.itemId) : null
  if (itemId && !ID.test(itemId)) throw Object.assign(new Error('Bad item'), { status: 400 })

  const plan = await d.planBasics(String(planId)).catch(() => { throw Object.assign(new Error('Bad service id'), { status: 400 }) })
  const [roster, leaders, thread] = await Promise.all([
    d.planRoster(String(planId)).catch(() => []),
    d.loadLeaders().catch(() => []),
    readThread(planId),
  ])
  if (thread.comments.length >= MAX_PER_PLAN) throw Object.assign(new Error('This service has too many comments.'), { status: 422 })

  let parent = null
  if (input.parentId) {
    parent = thread.comments.find(c => c.id === String(input.parentId))
    if (!parent) throw Object.assign(new Error('That comment was deleted.'), { status: 404 })
    if (parent.parentId) parent = thread.comments.find(c => c.id === parent.parentId) || parent   // one level
  }

  const authorId = String(user.id)
  const author = nameOf(user)
  const tagged = checkServiceMentions(text, input.mentions, { authorId, leaders, roster, viewer: user.role === 'viewer' })
  const now = new Date().toISOString()
  const comment = {
    type: SERVICE_COMMENT_TYPE, id: newId(), planId: String(planId), authorId, author, body: text,
    itemId: parent ? (parent.itemId || null) : itemId,
    itemTitle: parent ? (parent.itemTitle || '') : (itemId ? String(input.itemTitle || '').slice(0, 120) : ''),
    parentId: parent?.id || null,
    mentions: [...tagged.people.map(p => ({ type: 'person', id: p.id, label: p.name })),
               ...tagged.teams.map(t => ({ type: 'team', teamId: t.teamId, label: t.label }))],
    likes: [], createdAt: now,
  }
  // Re-read just before saving, so a comment posted a moment ago isn't lost.
  const latest = await readThread(planId)
  latest.comments.push(comment)
  await saveThread(planId, latest)
  await setCommentCount(planId, latest.comments.length).catch(err => console.error('comment count failed:', err.message))

  const service = dayOf(plan.startsAt)
  const who = commentRecipients({ authorId, tagged, replyTo: parent?.authorId })
  const notifiedIds = [...who.keys()]

  // "New comments" for everyone else on the service (worked out on read).
  await updateIndex(String(planId), { service, startsAt: plan.startsAt }, recent => [{
    id: comment.id, at: now, authorId, author, quote: shortQuote(text),
    audience: commentAudience(roster, { authorId, notified: notifiedIds }),
  }, ...recent]).catch(err => console.error('comment index failed:', err.message))

  // Mentions and replies: an unread entry each (first, so the push badge counts it), then a push.
  if (who.size) {
    const groups = new Map()
    for (const [id, w] of who) {
      const k = JSON.stringify(w)
      if (!groups.has(k)) groups.set(k, { ...w, ids: [] })
      groups.get(k).ids.push(id)
    }
    for (const g of groups.values()) {
      await addUnreadMention(g.ids, {
        kind: 'svc-mention', type: SERVICE_COMMENT_TYPE, noteId: `svc-${comment.id}`, planId: String(planId),
        commentId: comment.id, service, author, quote: shortQuote(text), at: now,
        ...(g.reply ? { reply: true } : { via: g.via }),
      }).catch(err => console.error('comment unread failed:', err.message))
    }
    const log = startLog('service-comment', `${author} on ${service}: ${shortQuote(text)}`, { planId: String(planId), commentId: comment.id })
    const countFor = await d.badgeContext().catch(() => null)
    const names = Object.fromEntries([...roster.filter(m => m.personId).map(m => [String(m.personId), m.name]), ...leaders.map(l => [l.id, l.name])])
    await Promise.all([...who].map(([id, w]) => d.pushTo(id, {
      ...pushWording({ author, service, quote: text, ...w }),
      url: `/people#/services/${planId}/comments`, tag: `svccomment-${comment.id}`,
      badgeFor: countFor && names[id] ? dev => countFor(names[id], dev.crew) : undefined,
      log, logName: names[id] || '',
    }).catch(err => { console.error('comment push to', id, 'failed:', err.message); return 0 })))
    await saveLog(log).catch(err => console.error('notification log failed:', err.message))
  }

  return {
    comment: shapeComment(comment, user),
    notified: {
      people: tagged.people.map(p => p.name), teams: tagged.teams.map(t => t.label),
      replied: parent && parent.authorId !== authorId ? parent.author : null,
    },
  }
}

// Change your own comment's words. No new notifications.
export async function editComment(user, planId, commentId, body) {
  if (!ID.test(String(planId))) throw Object.assign(new Error('Bad service id'), { status: 400 })
  const text = String(body || '').trim()
  if (!text) throw Object.assign(new Error('Comment cannot be empty'), { status: 400 })
  if (text.length > BODY_MAX) throw Object.assign(new Error(`Comment too long (max ${BODY_MAX} characters)`), { status: 422 })
  const thread = await readThread(planId)
  const c = thread.comments.find(x => x.id === String(commentId))
  if (!c) throw Object.assign(new Error('That comment was deleted.'), { status: 404 })
  if (c.authorId !== String(user.id)) throw Object.assign(new Error('You can only edit your own comments.'), { status: 403 })
  c.body = text
  c.editedAt = new Date().toISOString()
  c.mentions = (c.mentions || []).filter(m => text.includes(`@${m.label}`))
  await saveThread(planId, thread)
  return shapeComment(c, user)
}

// Delete your own comment (admins: any). A comment's replies go with it.
// → ids removed
export async function deleteComment(user, planId, commentId, admin = false) {
  if (!ID.test(String(planId))) throw Object.assign(new Error('Bad service id'), { status: 400 })
  const thread = await readThread(planId)
  const c = thread.comments.find(x => x.id === String(commentId))
  if (!c) return []
  if (c.authorId !== String(user.id) && !admin) throw Object.assign(new Error('You can only delete your own comments.'), { status: 403 })
  const gone = new Set([c.id, ...thread.comments.filter(x => x.parentId === c.id).map(x => x.id)])
  thread.comments = thread.comments.filter(x => !gone.has(x.id))
  await saveThread(planId, thread)
  await setCommentCount(planId, thread.comments.length).catch(err => console.error('comment count failed:', err.message))
  await updateIndex(String(planId), {}, recent => recent.filter(r => !gone.has(r.id)))
    .catch(err => console.error('comment index failed:', err.message))
  return [...gone]
}

export async function likeComment(user, planId, commentId, like = true) {
  if (!ID.test(String(planId))) throw Object.assign(new Error('Bad service id'), { status: 400 })
  const thread = await readThread(planId)
  const c = thread.comments.find(x => x.id === String(commentId))
  if (!c) throw Object.assign(new Error('That comment was deleted.'), { status: 404 })
  const me = { id: String(user.id), name: nameOf(user) }
  c.likes = (c.likes || []).filter(l => l.id !== me.id)
  if (like) c.likes.push({ ...me, at: new Date().toISOString() })
  await saveThread(planId, thread)
  return shapeComment(c, user)
}

// Bulk delete: every service comment, the index, everyone's seen marks, and
// every service-comment entry in people's unread lists (mentions/<pcoId>.json).
// dryRun: count only. → { files, comments, unreadEntries, deleted }
export async function purgeServiceComments({ dryRun = true } = {}) {
  if (!storeReady()) return { files: 0, comments: 0, unreadEntries: 0, deleted: false }
  const files = await kvList(SERVICE_COMMENTS_PREFIX)
  let comments = 0
  for (const p of files.filter(f => f.startsWith(`${SERVICE_COMMENTS_PREFIX}plans/`))) {
    comments += ((await kvRead(p))?.comments || []).filter(c => c.type === SERVICE_COMMENT_TYPE).length
  }
  let unreadEntries = 0
  const rewrites = []
  for (const p of await kvList('mentions/')) {
    const list = (await kvRead(p))?.unread || []
    const left = list.filter(e => e.type !== SERVICE_COMMENT_TYPE)
    if (left.length !== list.length) { unreadEntries += list.length - left.length; rewrites.push([p, left]) }
  }
  if (!dryRun) {
    for (const [p, left] of rewrites) await kvWrite(p, { unread: left })
    await kvDelete(files)
    _counts = null
  }
  return { files: files.length, comments, unreadEntries, deleted: !dryRun }
}
