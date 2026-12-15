import { requireAuth, isAdmin } from './_lib/auth.js'
import { askedNow, bumpStatus, bumpNow } from './_lib/serveAsks.js'
import { emailAsk, answerPage } from './_lib/serveEmail.js'
import { getFieldOptions, FIELD } from './_lib/pco.js'
import { commentCounts } from './_lib/serviceComments.js'
import { songLibrary, recentSongs, songChoices, addSong } from './_lib/songs.js'
import { upcomingServices, serviceDetail, canEditServices, canScheduleServices, updateItem, addItem, deleteItem, reorderItems, spotCandidates, schedulePerson, unschedulePerson, answerAsk, bumpTarget, removeMember, teamPositions, openSpots, setSpotCount } from './_lib/services.js'

// GET /api/meta → the Crew and YA Status options, straight from PCO, so the
// pickers always match what /api/person will accept.
//
// The Services tab reads through here too, so the app keeps to Vercel Hobby's
// 12 serverless functions (api/_lib/services.js):
// GET /api/meta?services=1[&fresh=1]  → upcoming YA services (each with comments: n)
// GET /api/meta?services=past[&fresh=1] → the last 10, newest first
// GET /api/meta?plan=<id>[&fresh=1]   → one service: order, team, open spots, canEdit
// PATCH  /api/meta?plan=<id>&item=<id>  { changes, before } → save one order item's
//   title, length, notes and Person note
// POST   /api/meta?plan=<id>  { fields, afterId } → add an item below afterId (or at the end)
// POST   /api/meta?plan=<id>  { song: { songId, arrangementId, keyId }, afterId } → add a song
//   from the Planning Center library the same way (_lib/songs.js)
// DELETE /api/meta?plan=<id>&item=<id>  { before } → remove one item
// PUT    /api/meta?plan=<id>  { ids, before } → put the items in a new order
//   (all four for Services editors only; see canEditServices)
// GET    /api/meta?songs=1[&fresh=1] → { recent, library }: songs sung at YA lately
//   (with the key and arrangement used last) and the whole song library
// GET    /api/meta?song=<id> → one song's arrangements and keys, and YA's last use
//   (both for Services editors only, for the Add song sheet)
// GET    /api/meta?plan=<id>&team=<id>&position=<name> → who could fill that open spot
// POST   /api/meta?plan=<id>&schedule=1  { teamId, position, personId, sendNow, note } → ask them
//   (with sendNow, the Toolkit emails them the request with Accept / Decline, and
//   they also get a push if they have the Toolkit's notifications on)
// GET / POST /serve?t=<signed link>&a=accept|decline → the emailed request's answer
//   page (vercel.json → /api/meta?serve=1; no sign-in, _lib/serveEmail.js)
// DELETE /api/meta?plan=<id>&member=<id> → Undo: take back a request just made
//   (these three for Services schedulers and up; see canScheduleServices)
// POST   /api/meta?plan=<id>&member=<id>&answer=accept|decline  { reason } → answer
//   your own request to serve (anyone, for their own request only)
// GET    /api/meta?positions=1 → the service type's teams and their positions (schedulers)
// POST   /api/meta?plan=<id>&needed=new  { teamId, positionId | position, quantity } → open more spots
// PATCH  /api/meta?plan=<id>&needed=<id>  { quantity, before } → change how many are open
// DELETE /api/meta?plan=<id>&needed=<id>  { before } → remove those open spots
// DELETE /api/meta?plan=<id>&member=<id>&remove=1  { reopen } → take someone off
//   their spot, and leave it open unless reopen is false (schedulers and up)
// GET    /api/meta?plan=<id>&member=<id>&bump=1 → can this waiting request be bumped now
// POST   /api/meta?plan=<id>&member=<id>&bump=1 → bump it: one more push to them
//   (both for Services schedulers and up; at most once every 12 hours per request)
const SERVICES_MS = 60_000
const _services = new Map()   // key → { at, data }

async function cached(key, fresh, load) {
  const hit = _services.get(key)
  if (hit && !fresh && Date.now() - hit.at < SERVICES_MS) return hit.data
  const data = await load()
  _services.set(key, { at: Date.now(), data })
  return data
}

export default async function handler(req, res) {
  // The page a request-to-serve email's Accept / Decline opens (/serve). No
  // Toolkit sign-in: its signed link names the one request (_lib/serveEmail.js).
  if (req.query?.serve && (req.method === 'GET' || req.method === 'POST')) {
    return answerPage(req, res, { answered: plan => {
      for (const key of _services.keys()) if (key.startsWith(`plan:${plan}:`) || key.startsWith('list:')) _services.delete(key)
    } })
  }
  const user = await requireAuth(req, res)
  if (!user) return

  const { services, plan, item, fresh, team, position, schedule, member, answer, bump, needed, positions, remove, songs, song } = req.query || {}
  if ((songs || song) && !plan && req.method === 'GET') return listSongs(req, res, user, song ? String(song) : null)
  if (plan && member && remove && req.method === 'DELETE') return removeRequest(req, res, user, String(plan), String(member))
  if (positions && req.method === 'GET') return listPositions(req, res, user)
  if (plan && needed && ['POST', 'PATCH', 'DELETE'].includes(req.method)) return neededSpot(req, res, user, String(plan), String(needed))
  if (plan && member && bump && (req.method === 'GET' || req.method === 'POST')) return bumpRequest(req, res, user, String(plan), String(member))
  if (plan && member && answer && req.method === 'POST') return answerRequest(req, res, user, String(plan), String(member), String(answer))
  if (plan && ((req.method === 'GET' && team) || (req.method === 'POST' && schedule) || (req.method === 'DELETE' && member))) {
    return scheduleSpot(req, res, user, String(plan), { team, position, member })
  }
  if (plan && (req.method === 'PATCH' || req.method === 'DELETE') && item) return changeOrder(req, res, user, String(plan), String(item))
  if (plan && (req.method === 'POST' || req.method === 'PUT') && !item) return changeOrder(req, res, user, String(plan), null)
  if (req.method !== 'GET') return res.status(405).json({ error: 'Not allowed' })
  if (services || plan) {
    res.setHeader('Cache-Control', 'private, no-store')
    try {
      const data = plan
        ? await cached(`plan:${plan}:${user.id}`, !!fresh, async () =>
            serviceDetail(String(plan), user.id, await canEditServices(user, isAdmin(user)), await canScheduleServices(user, isAdmin(user))))
        : services === 'past'
          ? await cached(`past:${user.id}`, !!fresh, () => upcomingServices(user.id, 'past'))
          : await cached(`list:${user.id}`, !!fresh, () => upcomingServices(user.id))
      if (plan || !Array.isArray(data)) return res.json(data)
      // Each service's comment count, from one small file (never cached with
      // the Planning Center list, so a new comment shows on the next load).
      const counts = await commentCounts().catch(err => { console.error('comment counts failed:', err.message); return {} })
      return res.json(data.map(s => ({ ...s, comments: counts[String(s.id)] || 0 })))
    } catch (err) {
      console.error('meta.js services error:', err)
      if (err.message === 'bad plan') return res.status(400).json({ error: 'Bad service id' })
      if (/^PCO 40[134]/.test(err.message)) {
        return res.status(502).json({ error: "Planning Center didn't let the Toolkit read Services. Its Planning Center account needs access to the YA service type." })
      }
      return res.status(500).json({ error: "Couldn't load services from Planning Center" })
    }
  }

  try {
    const [crewOptions, statusOptions] = await Promise.all([getFieldOptions(FIELD.crew), getFieldOptions(FIELD.status)])
    res.json({ crewOptions, statusOptions })
  } catch (err) {
    console.error('meta.js error:', err)
    res.status(500).json({ error: "Couldn't load options from Planning Center" })
  }
}

// Change the service order from the Toolkit: save one item (PATCH), add one
// (POST), remove one (DELETE) or move items (PUT, the whole order).
async function changeOrder(req, res, user, plan, item) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (!(await canEditServices(user, isAdmin(user)))) {
    return res.status(403).json({ error: 'Only Services editors in Planning Center can change the order.' })
  }
  const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body) } catch { return {} } })() : (req.body || {})
  try {
    const out = req.method === 'PUT'
      ? await reorderItems(plan, body.ids, body.before || null)
      : req.method === 'POST'
      ? (body.song
        ? await addSong(plan, body.song, body.afterId ?? null)
        : await addItem(plan, body.fields || {}, body.afterId ?? null))
      : req.method === 'DELETE'
        ? await deleteItem(plan, item, body.before || null)
        : await updateItem(plan, item, body.changes || {}, body.before || null)
    for (const key of _services.keys()) if (key.startsWith(`plan:${plan}:`)) _services.delete(key)
    return res.json({ ok: true, ...out })
  } catch (err) {
    console.error(`meta.js ${req.method} item error:`, err)
    if (err.message === 'changed') return res.status(409).json({ error: req.method === 'PUT'
      ? 'Someone changed this order in Planning Center since you opened it. Here is the newer version.'
      : 'Someone changed this item in Planning Center since you opened it. Here is the newer version.' })
    if (err.message === 'needs title') return res.status(400).json({ error: 'Give the item a title.' })
    if (err.message === 'bad song') return res.status(400).json({ error: "That song, arrangement or key isn't in Planning Center anymore. Pick it again." })
    if (err.message === 'bad item' || err.message === 'bad length' || err.message === 'bad order') return res.status(400).json({ error: "That item can't be changed here." })
    if (/^PCO 40[13]/.test(err.message)) return res.status(502).json({ error: "Planning Center didn't let the Toolkit change this service." })
    return res.status(500).json({ error: "Couldn't save to Planning Center. Pull down to see what's there now." })
  }
}

// The Add song sheet: the song library and what YA sang lately (songs=1), or
// one song's arrangements and keys (song=<id>). Services editors only.
async function listSongs(req, res, user, songId) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (!(await canEditServices(user, isAdmin(user)))) {
    return res.status(403).json({ error: 'Only Services editors in Planning Center can add songs.' })
  }
  try {
    if (songId) return res.json(await songChoices(songId))
    const fresh = !!req.query.fresh
    const [recent, library] = await Promise.all([recentSongs(fresh), songLibrary(fresh)])
    return res.json({ recent, library })
  } catch (err) {
    console.error('meta.js songs error:', err)
    if (err.message === 'bad song') return res.status(404).json({ error: "That song isn't in Planning Center anymore." })
    if (/^PCO 40[13]/.test(err.message)) return res.status(502).json({ error: "Planning Center didn't let the Toolkit read the song library." })
    if (/^PCO 404/.test(err.message)) return res.status(404).json({ error: "That song isn't in Planning Center anymore." })
    return res.status(500).json({ error: "Couldn't load songs from Planning Center." })
  }
}

// Put someone on an open spot from the Team tab: see who could fill it (GET),
// ask one of them (POST), or take that back right after (DELETE, for Undo).
async function scheduleSpot(req, res, user, plan, { team, position, member }) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (!(await canScheduleServices(user, isAdmin(user)))) {
    return res.status(403).json({ error: 'Only Services schedulers in Planning Center can put people on a team.' })
  }
  const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body) } catch { return {} } })() : (req.body || {})
  try {
    if (req.method === 'GET') return res.json(await spotCandidates(plan, String(team), String(position || ''), user.id))
    const out = req.method === 'POST'
      ? await schedulePerson(plan, { teamId: body.teamId, position: body.position, personId: body.personId, sendNow: !!body.sendNow, note: body.note }, user.id)
      : await unschedulePerson(plan, String(member))
    for (const key of _services.keys()) if (key.startsWith(`plan:${plan}:`) || key.startsWith('list:')) _services.delete(key)
    // A request that went out now: push it to the person (_lib/serveAsks.js).
    // A penciled-in one waits until it's sent in Planning Center.
    // Planning Center sends no email for a request made through its API, so
    // the Toolkit emails it too, with Accept and Decline (_lib/serveEmail.js).
    let emailed = null
    if (req.method === 'POST' && out.sent) {
      const ask = { ...out, planId: plan, note: body.note }
      const [, mail] = await Promise.all([
        askedNow(ask, user.global_name || '').catch(err => console.error('serve push failed:', err.message)),
        emailAsk(ask, user.global_name || '').catch(err => { console.error('serve email failed:', err.message); return { skipped: 'failed' } }),
      ])
      emailed = !!mail?.sent
    }
    return res.json({ ok: true, ...out, ...(emailed === null ? {} : { emailed }) })
  } catch (err) {
    console.error(`meta.js ${req.method} schedule error:`, err)
    if (err.message === 'filled') return res.status(409).json({ error: 'That spot is already filled in Planning Center.' })
    if (err.message === 'past') return res.status(400).json({ error: 'This service has already happened.' })
    if (err.message === 'not free') return res.status(409).json({ error: "They're already on this service, blocked out, or said no to it." })
    if (err.message === 'not on team') return res.status(400).json({ error: "They aren't on this team in Planning Center." })
    if (err.message === 'changed') return res.status(409).json({ error: "They've already answered or been changed in Planning Center, so this can't be undone here." })
    if (err.message === 'bad spot' || err.message === 'bad plan') return res.status(400).json({ error: "That spot can't be filled here." })
    if (/^PCO 40[13]/.test(err.message)) return res.status(502).json({ error: "Planning Center didn't let the Toolkit schedule people on this service." })
    return res.status(500).json({ error: "Couldn't reach Planning Center. Pull down to see what's there now." })
  }
}

// Open spots on the Team tab: the teams and positions to pick from (GET
// positions), open more (POST), change how many (PATCH) or remove them (DELETE).
async function listPositions(req, res, user) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (!(await canScheduleServices(user, isAdmin(user)))) {
    return res.status(403).json({ error: 'Only Services schedulers in Planning Center can add open spots.' })
  }
  try {
    return res.json({ teams: await teamPositions(!!req.query.fresh) })
  } catch (err) {
    console.error('meta.js positions error:', err)
    return res.status(500).json({ error: "Couldn't load the teams from Planning Center." })
  }
}

async function neededSpot(req, res, user, plan, needed) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (!(await canScheduleServices(user, isAdmin(user)))) {
    return res.status(403).json({ error: 'Only Services schedulers in Planning Center can change open spots.' })
  }
  const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body) } catch { return {} } })() : (req.body || {})
  try {
    const out = req.method === 'POST'
      ? await openSpots(plan, { teamId: body.teamId, positionId: body.positionId, position: body.position, quantity: body.quantity })
      : await setSpotCount(plan, needed, req.method === 'DELETE' ? 0 : body.quantity, body.before ?? null)
    for (const key of _services.keys()) if (key.startsWith(`plan:${plan}:`) || key.startsWith('list:')) _services.delete(key)
    return res.json({ ok: true, ...out })
  } catch (err) {
    console.error(`meta.js ${req.method} needed error:`, err)
    if (err.message === 'changed') return res.status(409).json({ error: 'Someone changed these open spots in Planning Center since you opened them. Here is what is there now.' })
    if (err.message === 'past') return res.status(400).json({ error: 'This service has already happened.' })
    if (err.message === 'split') return res.status(400).json({ error: 'This team is scheduled by service time, so add its open spots in Planning Center.' })
    if (err.message === 'bad count') return res.status(400).json({ error: `Pick between 1 and 20 open spots.` })
    if (err.message === 'bad spot' || err.message === 'bad plan') return res.status(400).json({ error: "That position can't be opened here." })
    if (err.message === 'no access' || /^PCO 40[13]/.test(err.message)) return res.status(502).json({ error: "Planning Center didn't let the Toolkit change open spots on this service." })
    return res.status(500).json({ error: "Couldn't reach Planning Center. Try again in a moment." })
  }
}

// Answer your own request to serve from the service page (Accept / Decline).
async function answerRequest(req, res, user, plan, member, answer) {
  res.setHeader('Cache-Control', 'private, no-store')
  const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body) } catch { return {} } })() : (req.body || {})
  try {
    const out = await answerAsk(plan, member, user.id, answer, body.reason || '')
    for (const key of _services.keys()) if (key.startsWith(`plan:${plan}:`) || key === `list:${user.id}`) _services.delete(key)
    return res.json({ ok: true, ...out })
  } catch (err) {
    console.error('meta.js answer error:', err)
    if (err.message === 'not yours') return res.status(403).json({ error: 'You can only answer your own request.' })
    if (err.message === 'changed') return res.status(409).json({ error: 'This request was already answered or changed in Planning Center.' })
    if (err.message === 'bad answer') return res.status(400).json({ error: "That request can't be answered here." })
    if (/^PCO 40[13]/.test(err.message)) return res.status(502).json({ error: "Planning Center didn't let the Toolkit answer this request. Answer it in Planning Center." })
    return res.status(500).json({ error: "Couldn't reach Planning Center. Try again, or answer it in Planning Center." })
  }
}

// Bump someone who hasn't answered a request to serve (the person sheet on the
// Team tab): GET says whether it can go now, POST sends the push.
const BUMP_WHY = {
  'push-off': "Notifications aren't set up for the Toolkit.",
  'no-devices': "They haven't turned on the Toolkit's notifications, so a bump can't reach them.",
  'too-soon': 'They were bumped in the last 12 hours.',
  'quiet-hours': "It's quiet hours (9 PM to 8 AM), so bump them in the morning.",
}
async function bumpRequest(req, res, user, plan, member) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (!(await canScheduleServices(user, isAdmin(user)))) {
    return res.status(403).json({ error: 'Only Services schedulers in Planning Center can bump a request.' })
  }
  try {
    const ask = await bumpTarget(plan, member)
    if (req.method === 'GET') {
      const st = await bumpStatus(ask)
      return res.json({ ...st, why: st.why, message: BUMP_WHY[st.why] || '' })
    }
    const out = await bumpNow(ask, user.global_name || '')
    return res.json({ ok: true, ...out })
  } catch (err) {
    if (BUMP_WHY[err.message]) return res.status(409).json({ error: BUMP_WHY[err.message], why: err.message })
    console.error('meta.js bump error:', err)
    if (err.message === 'changed') return res.status(409).json({ error: "They've already answered or been changed in Planning Center." })
    if (err.message === 'not sent') return res.status(409).json({ error: "This request hasn't been sent yet, so there's nothing to bump. Send it in Planning Center first." })
    if (err.message === 'past') return res.status(400).json({ error: 'This service has already happened.' })
    if (err.message === 'bad member' || err.message === 'bad plan') return res.status(400).json({ error: "That request can't be bumped here." })
    if (/^PCO 40[13]/.test(err.message)) return res.status(502).json({ error: "Planning Center didn't let the Toolkit read this request." })
    return res.status(500).json({ error: "Couldn't send the bump. Try again in a minute." })
  }
}

// Take someone off their spot on a service (the person sheet on the Team tab).
async function removeRequest(req, res, user, plan, member) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (!(await canScheduleServices(user, isAdmin(user)))) {
    return res.status(403).json({ error: 'Only Services schedulers in Planning Center can take someone off a service.' })
  }
  const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body) } catch { return {} } })() : (req.body || {})
  try {
    const out = await removeMember(plan, member, { reopen: body.reopen !== false })
    for (const key of _services.keys()) if (key.startsWith(`plan:${plan}:`) || key.startsWith('list:')) _services.delete(key)
    return res.json({ ok: true, ...out })
  } catch (err) {
    console.error('meta.js remove error:', err)
    if (err.message === 'changed') return res.status(409).json({ error: "They're already off this service in Planning Center." })
    if (err.message === 'past') return res.status(400).json({ error: 'This service has already happened.' })
    if (err.message === 'bad member' || err.message === 'bad plan') return res.status(400).json({ error: "That person can't be removed here." })
    if (/^PCO 40[13]/.test(err.message)) return res.status(502).json({ error: "Planning Center didn't let the Toolkit take them off this service." })
    return res.status(500).json({ error: "Couldn't reach Planning Center. Pull down to see what's there now." })
  }
}
