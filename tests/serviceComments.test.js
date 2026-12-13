// Comments on services: api/_lib/serviceComments.js (saving, mentions, who
// hears about it, bulk delete), the unread rules in api/_lib/push.js, Home's
// rows (src/components/needsYou.js) and the app's helpers
// (src/components/serviceComments.js). Uses an in-memory store; nothing
// reaches Planning Center or Vercel Blob.
// Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  addComment, editComment, deleteComment, likeComment, listComments, purgeServiceComments,
  checkServiceMentions, commentRecipients, commentAudience, planPath,
  commentCounts, __resetCommentCounts, COUNTS_PATH,
} from '../api/_lib/serviceComments.js'
import { __setStore, __resetServiceIndex, unreadMentions, markPlanRead, serviceUnread, SERVICE_INDEX_PATH } from '../api/_lib/push.js'
import { needsYou } from '../src/components/needsYou.js'
import { commentTargets, commentMentions, threadsOf } from '../src/components/serviceComments.js'

function memoryStore() {
  const m = new Map()
  return {
    m,
    async read(p) { return m.has(p) ? JSON.parse(m.get(p)) : null },
    async write(p, o) { m.set(p, JSON.stringify(o)) },
    async list(prefix) { return [...m.keys()].filter(k => k.startsWith(prefix)) },
    async del(paths) { for (const p of paths) m.delete(p) },
  }
}

const PLAN = '93544464'
const roster = [
  { id: 'm1', personId: '1', name: 'Connor Takata', team: 'Production', teamId: '10', position: 'Director', status: 'confirmed' },
  { id: 'm2', personId: '2', name: 'Tyler Campbell', team: 'Band', teamId: '20', position: 'Vocals', status: 'confirmed' },
  { id: 'm3', personId: '3', name: 'Ana Ruiz', team: 'Band', teamId: '20', position: 'Keys', status: 'waiting' },
  { id: 'm4', personId: '4', name: 'Sam Lee', team: 'Band', teamId: '20', position: 'Bass', status: 'declined' },
  { id: 'm5', personId: '5', name: 'Pat Gomez', team: 'Lobby', teamId: '30', position: 'Greeter', status: 'confirmed' },
]
const leaders = [{ id: '1', name: 'Connor Takata' }, { id: '9', name: 'Vinny Diaz', crewLabel: 'College Life' }]
const connor = { id: '1', global_name: 'Connor Takata', role: 'leader' }
const tyler = { id: '2', global_name: 'Tyler Campbell', role: 'viewer' }

let store, pushes
const deps = () => ({
  planBasics: async id => ({ id, startsAt: '2026-12-18T03:00:00Z' }),
  planRoster: async () => roster,
  loadLeaders: async () => leaders,
  badgeContext: async () => null,
  pushTo: async (id, note) => { pushes.push({ id, ...note }); return 1 },
})
beforeEach(() => {
  store = memoryStore()
  __setStore(store)
  __resetServiceIndex()
  __resetCommentCounts()
  pushes = []
})

// ── Mentions ────────────────────────────────────────────────────────────
test('mentions count only when real and still in the text; never the author', () => {
  const r = checkServiceMentions('@Tyler Campbell and @Vinny Diaz, see @Band', [
    { type: 'person', id: '2' }, { type: 'person', id: '9' }, { type: 'person', id: '1' },
    { type: 'person', id: '5' },                       // picked, then deleted from the text
    { type: 'team', teamId: '20' },
  ], { authorId: '1', leaders, roster })
  assert.deepEqual(r.people, [{ id: '2', name: 'Tyler Campbell' }, { id: '9', name: 'Vinny Diaz' }])
  assert.deepEqual(r.teams, [{ teamId: '20', label: 'Band', ids: ['2', '3'] }])   // Sam declined
})

test('someone who declined, or is not on the service and not a leader, cannot be mentioned', () => {
  const r = checkServiceMentions('@Sam Lee @Nobody', [{ type: 'person', id: '4' }, { type: 'person', id: '77' }], { authorId: '1', leaders, roster })
  assert.deepEqual(r.people, [])
})

test('view-only accounts can mention people but not whole teams', () => {
  const r = checkServiceMentions('@Band @Pat Gomez', [{ type: 'team', teamId: '20' }, { type: 'person', id: '5' }], { authorId: '2', leaders, roster, viewer: true })
  assert.deepEqual(r.teams, [])
  assert.deepEqual(r.people.map(p => p.id), ['5'])
})

test('a direct mention beats a team mention, which beats a reply; never the author', () => {
  const who = commentRecipients({
    authorId: '1',
    tagged: { people: [{ id: '3', name: 'Ana' }], teams: [{ teamId: '20', label: 'Band', ids: ['2', '3', '1'] }] },
    replyTo: '5',
  })
  assert.deepEqual(Object.fromEntries(who), {
    3: { via: 'you', reply: false }, 2: { via: 'Band', reply: false }, 5: { via: null, reply: true },
  })
})

test('new comments go to everyone on the service who has not declined, minus the author and anyone already told', () => {
  assert.deepEqual(commentAudience(roster, { authorId: '1', notified: ['2'] }), ['3', '5'])
})

// ── Saving and who hears about it ───────────────────────────────────────
test('a comment is saved with its type, and @mentions get an unread row and a push', async () => {
  const r = await addComment(connor, PLAN, { body: 'Can @Band run it at 6? @Pat Gomez thanks', mentions: [{ type: 'team', teamId: '20' }, { type: 'person', id: '5' }] }, deps())
  assert.deepEqual(r.notified, { people: ['Pat Gomez'], teams: ['Band'], replied: null })
  const saved = await store.read(planPath(PLAN))
  assert.equal(saved.type, 'service-comments')
  assert.equal(saved.comments[0].type, 'service-comment')
  assert.equal(saved.comments[0].author, 'Connor Takata')

  assert.deepEqual(pushes.map(p => [p.id, p.title]).sort(), [['2', 'Connor mentioned Band'], ['3', 'Connor mentioned Band'], ['5', 'Connor mentioned you']])
  assert.equal(pushes[0].url, `/people#/services/${PLAN}/comments`)
  assert.match(pushes[0].body, /^on Thu, Dec 17: "Can @Band/)

  const pat = await unreadMentions('5')
  assert.equal(pat.length, 1)
  assert.equal(pat[0].kind, 'svc-mention')
  assert.equal(pat[0].type, 'service-comment')
  assert.equal(pat[0].via, 'you')
  // Everyone on the service was told directly, so nobody also gets "new comments".
  assert.deepEqual(await serviceUnread('3'), [])
})

test('everyone else on the service sees one "new comments" row (no push) until they open the Comments tab', async () => {
  await addComment(connor, PLAN, { body: 'First thought' }, deps())
  await addComment(connor, PLAN, { body: 'Second thought' }, deps())
  assert.equal(pushes.length, 0)
  const ana = await unreadMentions('3')
  assert.equal(ana.length, 1)
  assert.equal(ana[0].kind, 'svc-comment')
  assert.equal(ana[0].count, 2)
  assert.equal(ana[0].quote, 'Second thought')
  assert.equal(ana[0].service, 'Thu, Dec 17')
  assert.deepEqual(await unreadMentions('4'), [])        // declined
  assert.deepEqual(await unreadMentions('1'), [])        // the author
  assert.deepEqual(await markPlanRead('3', PLAN), [])
  await new Promise(r => setTimeout(r, 5))
  await addComment(connor, PLAN, { body: 'Third' }, deps())
  assert.equal((await unreadMentions('3'))[0].count, 1)   // only what came after
})

test('a reply tells the comment’s author; replies to a reply stay one level deep', async () => {
  const { comment: top } = await addComment(tyler, PLAN, { body: 'What key?', itemId: '555', itemTitle: 'Song' }, deps())
  pushes = []
  const { comment: reply, notified } = await addComment(connor, PLAN, { body: 'G', parentId: top.id }, deps())
  assert.equal(notified.replied, 'Tyler Campbell')
  assert.equal(reply.parentId, top.id)
  assert.equal(reply.itemId, '555')                      // a reply is about the same item
  assert.deepEqual(pushes.map(p => [p.id, p.title]), [['2', 'Connor replied to you']])
  const { comment: deeper } = await addComment(tyler, PLAN, { body: 'Thanks', parentId: reply.id }, deps())
  assert.equal(deeper.parentId, top.id)
  const tylerRows = await unreadMentions('2')
  assert.equal(tylerRows.find(e => e.kind === 'svc-mention').reply, true)
  // Opening the Comments tab clears the reply too.
  assert.deepEqual((await markPlanRead('2', PLAN)).filter(e => e.planId === PLAN), [])
})

test('only your own comment can be edited; admins can delete any, and replies go with it', async () => {
  const { comment: top } = await addComment(tyler, PLAN, { body: 'Hi' }, deps())
  await addComment(connor, PLAN, { body: 'Hey', parentId: top.id }, deps())
  await assert.rejects(editComment(connor, PLAN, top.id, 'changed'), /your own/)
  const edited = await editComment(tyler, PLAN, top.id, 'Hi all')
  assert.equal(edited.body, 'Hi all')
  assert.ok(edited.editedAt)
  await assert.rejects(deleteComment({ id: '3', global_name: 'Ana Ruiz' }, PLAN, top.id, false), /your own/)
  const gone = await deleteComment(connor, PLAN, top.id, true)
  assert.equal(gone.length, 2)
  assert.deepEqual(await listComments(PLAN, connor), [])
  assert.deepEqual(await serviceUnread('5'), [])          // its "new comments" went too
})

test('likes show by name and toggle', async () => {
  const { comment } = await addComment(connor, PLAN, { body: 'Hi' }, deps())
  const liked = await likeComment(tyler, PLAN, comment.id, true)
  assert.deepEqual(liked.likes, ['Tyler Campbell'])
  assert.equal(liked.likedByMe, true)
  assert.deepEqual((await likeComment(tyler, PLAN, comment.id, false)).likes, [])
})

test('empty, too long or bad ids are refused', async () => {
  await assert.rejects(addComment(connor, PLAN, { body: '  ' }, deps()), /empty/)
  await assert.rejects(addComment(connor, PLAN, { body: 'x'.repeat(2001) }, deps()), /too long/)
  await assert.rejects(addComment(connor, 'abc', { body: 'x' }, deps()), /Bad service/)
  await assert.rejects(addComment(connor, PLAN, { body: 'x' }, { ...deps(), planBasics: async () => { throw new Error('bad plan') } }), /Bad service/)
})

// ── Bulk delete ─────────────────────────────────────────────────────────
test('each service keeps a comment count for the Services list, replies included', async () => {
  const a = await addComment(connor, PLAN, { body: 'First' }, deps())
  await addComment(tyler, PLAN, { body: 'Reply', parentId: a.comment.id }, deps())
  await addComment(connor, '777', { body: 'Other service' }, deps())
  assert.deepEqual(await commentCounts(true), { [PLAN]: 2, 777: 1 })
  assert.equal((await store.read(COUNTS_PATH)).type, 'service-comments-counts')
  await deleteComment(connor, PLAN, a.comment.id)          // its reply goes too
  assert.deepEqual(await commentCounts(true), { 777: 1 })
})

test('a missing counts file is rebuilt from the saved comments', async () => {
  await addComment(connor, PLAN, { body: 'One' }, deps())
  await addComment(connor, PLAN, { body: 'Two' }, deps())
  store.m.delete(COUNTS_PATH)
  __resetCommentCounts()
  assert.deepEqual(await commentCounts(), { [PLAN]: 2 })
  assert.ok(store.m.has(COUNTS_PATH))
})

test('bulk delete finds every service comment by its type and prefix, and leaves guest notes alone', async () => {
  await addComment(connor, PLAN, { body: 'Hi @Pat Gomez', mentions: [{ type: 'person', id: '5' }] }, deps())
  await addComment(connor, '93760451', { body: 'Another' }, deps())
  await markPlanRead('3', PLAN)
  // Pat also has an ordinary guest mention, which must stay.
  const pat = await store.read('mentions/5.json')
  pat.unread.push({ noteId: '777', personId: '50', guest: 'Katelyn', author: 'Vinny', quote: 'hey', at: new Date().toISOString() })
  await store.write('mentions/5.json', pat)

  const dry = await purgeServiceComments({ dryRun: true })
  assert.equal(dry.deleted, false)
  assert.equal(dry.comments, 2)
  assert.equal(dry.unreadEntries, 1)
  assert.ok(dry.files >= 4)                               // 2 plans + index + a seen file
  assert.ok(await store.read(SERVICE_INDEX_PATH))

  const done = await purgeServiceComments({ dryRun: false })
  assert.equal(done.deleted, true)
  assert.deepEqual(await store.list('service-comments/'), [])
  __resetServiceIndex()
  assert.deepEqual((await unreadMentions('5')).map(e => e.noteId), ['777'])
})

// ── Home ────────────────────────────────────────────────────────────────
test('Home lists service mentions after guest mentions and new comments last, opening the service', () => {
  const at = new Date().toISOString()
  const rows = needsYou({ unread: [
    { kind: 'svc-comment', type: 'service-comment', noteId: 'svc-new-1', planId: 1, service: 'Thu, Dec 17', count: 2, at },
    { noteId: '5', personId: '50', guest: 'Katelyn', author: 'Vinny', at },
    { kind: 'comment', noteId: '6', personId: '51', guest: 'Levi', author: 'Sam', at, count: 1 },
    { kind: 'svc-mention', type: 'service-comment', noteId: 'svc-a', planId: 1, service: 'Thu, Dec 17', at },
  ] })
  assert.deepEqual(rows.map(r => r.kind), ['mention', 'svc-mention', 'comment', 'svc-comment'])
  assert.equal(rows[1].planId, '1')
  assert.equal(rows[3].key, 'svc-comment-svc-new-1')
})

// ── The app's helpers ───────────────────────────────────────────────────
test('mention list: teams on the service, then people on it and leaders, A to Z, without the declined', () => {
  const t = commentTargets({ team: roster }, leaders)
  assert.deepEqual(t.map(x => x.label), ['Band', 'Lobby', 'Production', 'Ana Ruiz', 'Connor Takata', 'Pat Gomez', 'Tyler Campbell', 'Vinny Diaz'])
  assert.equal(t[0].sub, '2 on Band this service')
  assert.ok(!commentTargets({ team: roster }, leaders, { viewOnly: true }).some(x => x.type === 'team'))
  const picked = [t[0], t.find(x => x.label === 'Ana Ruiz'), t.find(x => x.label === 'Pat Gomez')]
  assert.deepEqual(commentMentions('@Band and @Ana Ruiz', picked), [{ type: 'team', teamId: '20' }, { type: 'person', id: '3' }])
})

test('threads newest first with replies oldest first', () => {
  const c = [
    { id: 'a', createdAt: '2026-12-12T01:00:00Z', itemId: '7' },
    { id: 'b', createdAt: '2026-12-12T02:00:00Z' },
    { id: 'r2', parentId: 'a', createdAt: '2026-12-12T04:00:00Z', itemId: '7' },
    { id: 'r1', parentId: 'a', createdAt: '2026-12-12T03:00:00Z', itemId: '7' },
  ]
  const t = threadsOf(c)
  assert.deepEqual(t.map(x => x.id), ['b', 'a'])
  assert.deepEqual(t[1].replies.map(x => x.id), ['r1', 'r2'])
  assert.deepEqual(threadsOf(c, '7').map(x => x.id), ['a'])
})
