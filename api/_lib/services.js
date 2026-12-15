// Planning Center Services, read-only, for the Services tab.
//
//   upcomingServices(userId, 'upcoming' | 'past') → [{ id, startsAt, title, scheduled, confirmed, open, me }]
//   serviceDetail(planId, userId) → { id, startsAt, endsAt, times, sections, team, needed, people }
//   canEditServices(user) → may this person change a service order from the Toolkit
//     (by their Planning Center level for the YA service type: see servicesLevel)
//   updateItem(planId, itemId, changes, before) → saves one item's details
//   addItem(planId, fields, afterId) → adds an item (below afterId, or at the end)
//   deleteItem(planId, itemId, before) → removes one item
//   reorderItems(planId, ids, before) → puts the plan's items in a new order
//     (and a moved item takes the before / during / after marking of where it lands)
//   canScheduleServices(user) → may this person put people on a team from the Toolkit
//   spotCandidates(planId, teamId, position, userId) → who could fill one open spot
//   schedulePerson(planId, spot, userId) → asks one person to fill an open spot
//   unschedulePerson(planId, memberId) → takes back a request the Toolkit just made (Undo)
//   openAsks() → every request waiting on an answer on the upcoming services
//   answerAsk(planId, memberId, userId, 'accept' | 'decline', reason) → the
//     signed-in leader answers their own request to serve
//   bumpTarget(planId, memberId) → one waiting request, checked, for a nudge push
//   removeMember(planId, memberId, { reopen }) → takes someone off their spot
//     (a scheduler), and by default leaves that spot open
//   teamPositions() → the service type's teams and their positions
//   openSpots(planId, spot) → opens more spots for one position on a team
//   setSpotCount(planId, neededId, quantity, before) → changes how many are
//     open for one position, or removes them (quantity 0)
//
// The writes are these: one service order item at a time (its title, length,
// notes (its description) and "Person" note), the order of the items (and a
// moved item's before / during / after marking), and one person at a time onto
// an open spot on a team, and the open spots themselves (how many are needed
// for a position). Plans come from the one service type
// in ministry.config.js (MINISTRY.pco.services.serviceType).
import { pcoFetch, pcoFetchAll, authHeader } from './pco.js'
import { peopleById, realAvatar } from './person.js'
import { MINISTRY } from '../../ministry.config.js'
import { positionChanges } from './servicePosition.js'

const TYPE = () => MINISTRY.pco.services.serviceType
const base = () => `/services/v2/service_types/${TYPE()}`
const UPCOMING = 8     // how many upcoming plans the list shows
const PAST = 10        // how many past plans, newest first

// The plan's main service time: a "service" time that isn't the rehearsal.
// (PCO lists rehearsal as a service time on this plan.) Falls back to the
// latest service time, then to the plan's own sort date.
export function mainTime(times = [], sortDate = null) {
  const service = times.filter(t => t.attributes.time_type === 'service')
  const main = service.find(t => !/rehears/i.test(t.attributes.name || '')) || service[service.length - 1]
  return main
    ? { startsAt: main.attributes.starts_at, endsAt: main.attributes.ends_at }
    : { startsAt: sortDate, endsAt: null }
}

const timesFor = (plan, included) => {
  const ids = new Set((plan.relationships?.plan_times?.data || []).map(t => t.id))
  return included.filter(i => i.type === 'PlanTime' && ids.has(i.id))
    .sort((a, b) => a.attributes.starts_at.localeCompare(b.attributes.starts_at))
}

// PlanPerson status: C confirmed · U unconfirmed (waiting) · D declined
const STATUS = { C: 'confirmed', U: 'waiting', D: 'declined' }

async function roster(planId) {
  const { data, included } = await pcoFetchAll(`${base()}/plans/${planId}/team_members?include=team&per_page=100`)
  const teams = Object.fromEntries(included.filter(i => i.type === 'Team').map(t => [t.id, t.attributes]))
  return data.map(m => {
    const teamId = m.relationships?.team?.data?.id
    return {
      id:       m.id,
      personId: m.relationships?.person?.data?.id || null,
      name:     m.attributes.name || 'Someone',
      position: m.attributes.team_position_name || '',
      status:   STATUS[m.attributes.status] || 'waiting',
      // Penciled in: Planning Center is holding their request until someone
      // sends it, so they haven't been asked yet.
      notSent:  m.attributes.status === 'U' && !!m.attributes.prepare_notification && !m.attributes.notification_sent_at,
      photo:    m.attributes.photo_thumbnail || null,
      // For the person's sheet on the Team tab (ServiceMemberSheet.jsx).
      askedAt:  m.attributes.created_at || null,
      sentAt:   m.attributes.notification_sent_at || null,
      answeredAt: m.attributes.status !== 'U' ? (m.attributes.status_updated_at || null) : null,
      askedBy:  m.attributes.scheduled_by_name || '',
      note:     m.attributes.notes || '',
      declineReason: m.attributes.decline_reason || '',
      teamId:   teamId || null,
      team:     teams[teamId]?.name || 'Team',
      teamSeq:  teams[teamId]?.sequence ?? 999,
    }
  })
}

// For service comments (api/_lib/serviceComments.js): who's on a plan, and
// its date. planBasics also proves the plan is a YA service (else 'bad plan').
export const planRoster = planId => roster(planId)
export async function planBasics(planId) {
  if (!/^\d+$/.test(String(planId))) throw new Error('bad plan')
  const r = await pcoFetch(`${base()}/plans/${planId}?include=plan_times`).catch(() => null)
  const plan = r?.data
  if (!plan?.id) throw new Error('bad plan')
  return {
    id: String(plan.id),
    ...mainTime(timesFor(plan, r.included || []), plan.attributes?.sort_date),
    title: plan.attributes?.title || plan.attributes?.series_title || '',
  }
}

// Open spots. Reading these needs Scheduler permission in Services; without
// it the list just shows no open spots rather than failing the whole page.
async function neededPositions(planId) {
  try {
    const { data, included } = await pcoFetchAll(`${base()}/plans/${planId}/needed_positions?include=team&per_page=100`)
    const teams = Object.fromEntries(included.filter(i => i.type === 'Team').map(t => [t.id, t.attributes.name]))
    return data.map(n => ({
      id:       n.id,
      position: n.attributes.team_position_name || 'Open spot',
      quantity: n.attributes.quantity || 1,
      teamId:   n.relationships?.team?.data?.id || null,
      team:     teams[n.relationships?.team?.data?.id] || '',
    }))
  } catch (err) {
    console.error('services: needed positions unavailable:', err.message)
    return null
  }
}

// The signed-in leader's part in one service. asked: the requests Planning
// Center has sent them that they haven't answered yet (penciled-in requests
// that haven't been sent don't count: they haven't been asked).
const myRole = (members, userId) => {
  const mine = members.filter(m => String(m.personId) === String(userId) && m.status !== 'declined')
  if (!mine.length) return null
  return {
    positions: mine.map(m => m.position).filter(Boolean),
    confirmed: mine.every(m => m.status === 'confirmed'),
    asked:     mine.filter(isAsk).map(m => ({ memberId: m.id, team: m.team, position: m.position })),
  }
}

// A request that's out and waiting on an answer: Unconfirmed and sent.
const isAsk = m => m.status === 'waiting' && !m.notSent && !!m.personId

// Every open request on the upcoming YA services (the same services the list
// shows), for the daily push to people who were asked in Planning Center.
//   → [{ memberId, personId, name, team, position, planId, startsAt }]
export async function openAsks() {
  const page = await pcoFetch(`${base()}/plans?filter=future&order=sort_date&per_page=${UPCOMING}&include=plan_times`)
  const plans = page.data || [], included = page.included || []
  const rosters = await eachLimited(plans, 4, p =>
    roster(p.id).catch(err => { console.error('services: roster failed', p.id, err.message); return [] }))
  return plans.flatMap((p, i) => {
    const { startsAt } = mainTime(timesFor(p, included), p.attributes.sort_date)
    return rosters[i].filter(isAsk).map(m =>
      ({ memberId: m.id, personId: String(m.personId), name: m.name, team: m.team, position: m.position, planId: String(p.id), startsAt }))
  })
}

// when: 'upcoming' (next few, soonest first) or 'past' (last few, newest first)
export async function upcomingServices(userId, when = 'upcoming') {
  const query = when === 'past'
    ? `filter=past&order=-sort_date&per_page=${PAST}`
    : `filter=future&order=sort_date&per_page=${UPCOMING}`
  const page = await pcoFetch(`${base()}/plans?${query}&include=plan_times`)
  const plans = page.data || [], included = page.included || []
  return Promise.all(plans.map(async p => {
    const members = await roster(p.id).catch(() => [])
    const going = members.filter(m => m.status !== 'declined')
    return {
      id:        p.id,
      ...mainTime(timesFor(p, included), p.attributes.sort_date),
      title:     p.attributes.title || p.attributes.series_title || '',
      scheduled: going.length,
      confirmed: going.filter(m => m.status === 'confirmed').length,
      open:      p.attributes.needed_positions_count || 0,
      items:     p.attributes.items_count || 0,
      me:        myRole(members, userId),
    }
  }))
}

// "4:00-4:15" style notes and long descriptions stay as written; the app
// shows the first lines.
// The item's notes by category ("Person", "Band", …). The Person note is who
// leads the item; the app edits that one and shows the others as they are.
export function itemNotesOf(i, included = []) {
  const ids = new Set((i.relationships?.item_notes?.data || []).map(n => n.id))
  return included.filter(x => x.type === 'ItemNote' && ids.has(x.id))
    .map(n => ({ id: n.id, category: n.attributes.category_name || '', content: (n.attributes.content || '').trim() }))
}
const isPersonNote = n => /^person$/i.test(n.category.trim())

function shapeItem(i, included) {
  const a = i.attributes
  const arrangementId = i.relationships?.arrangement?.data?.id
  const arrangement = arrangementId && included.find(x => x.type === 'Arrangement' && x.id === arrangementId)
  const notes = itemNotesOf(i, included)
  const person = notes.find(isPersonNote)
  return {
    id:       i.id,
    type:     a.item_type,                 // song · header · item · media
    title:    a.title || '',
    note:     (a.description || '').trim(),
    key:      a.key_name || null,
    length:   a.length || 0,               // seconds
    position: a.service_position,          // pre · during · post
    arrangement: arrangement?.attributes?.name || null,
    person:   person?.content || '',       // the "Person" item note: who leads it
    otherNotes: notes.filter(n => !isPersonNote(n) && n.content).map(n => ({ category: n.category, content: n.content })),
  }
}

// Items grouped under their headers, with a clock time for each item during
// the service, counted on from the service time by each item's length.
export function buildSections(items, startsAt) {
  const sections = []
  let current = null
  let clock = startsAt ? new Date(startsAt).getTime() : null
  for (const item of items) {
    if (item.type === 'header') {
      current = { id: item.id, title: item.title, items: [] }
      sections.push(current)
      continue
    }
    if (!current) { current = { title: '', items: [] }; sections.push(current) }
    const timed = item.position === 'during' && clock != null
    current.items.push({ ...item, at: timed ? new Date(clock).toISOString() : null })
    if (timed) clock += item.length * 1000
  }
  return sections.filter(s => s.items.length)
}

export async function serviceDetail(planId, userId, canEdit = false, canSchedule = false) {
  if (!/^\d+$/.test(String(planId))) throw new Error('bad plan')
  const [planRes, itemsRes, members, needed] = await Promise.all([
    pcoFetch(`${base()}/plans/${planId}?include=plan_times`),
    pcoFetchAll(`${base()}/plans/${planId}/items?include=arrangement,item_notes&per_page=100`),
    roster(planId),
    neededPositions(planId),
  ])
  const plan = planRes.data
  const times = timesFor(plan, planRes.included || [])
  const main = mainTime(times, plan.attributes.sort_date)
  const items = itemsRes.data
    .sort((a, b) => a.attributes.sequence - b.attributes.sequence)
    .map(i => shapeItem(i, itemsRes.included))

  // Profiles for everyone on the team, so tapping a name opens their page in
  // the app even if they aren't on the YA list.
  const ids = [...new Set(members.map(m => m.personId).filter(Boolean))]
  const people = ids.length ? await peopleById(ids).catch(() => ({})) : {}

  return {
    id:        plan.id,
    ...main,
    title:     plan.attributes.title || plan.attributes.series_title || '',
    canViewOrder: plan.attributes.can_view_order !== false,
    canEdit:   !!canEdit,
    canSchedule: !!canSchedule,
    times:     times.map(t => ({ name: t.attributes.name || '', type: t.attributes.time_type, startsAt: t.attributes.starts_at, endsAt: t.attributes.ends_at })),
    sections:  buildSections(items, main.startsAt),
    // Every item in order, headers included, for moving items around.
    order:     items.map(i => ({ id: i.id, type: i.type, title: i.title })),
    // The request's note and a decline's reason are for schedulers (and the
    // person themselves), as in Planning Center; everyone else gets the rest.
    team:      members
      .map(m => (canSchedule || String(m.personId) === String(userId) ? m : { ...m, note: '', declineReason: '' }))
      .sort((a, b) => a.teamSeq - b.teamSeq || a.team.localeCompare(b.team)),
    needed,
    me:        myRole(members, userId),
    people,
    pcoUrl:    plan.links?.html || null,
  }
}

// ── Editing one item ───────────────────────────────────────────────
// Who may edit: Toolkit admins, and leaders whose own Planning Center Services
// permission for the YA service type is Editor or Administrator (the levels
// that can edit a service order in Planning Center). Viewers never can. Writes
// go through the Toolkit's own Planning Center connection.
//
// Planning Center sets a person's level in three places: org-wide ("People and
// Plans", the person's `permissions`), on a folder, and on one service type.
// A folder or service type set to "Same as parent" has no level of its own and
// takes its parent's. So the level that counts for YA services is the most
// specific one set: the YA service type's, else its nearest folder's going up,
// else the org-wide level. (That can also be lower than the org-wide level, as
// in Planning Center.)
const EDIT_MS = 5 * 60_000
const FOLDER_MS = 60 * 60_000
const LEVELS = ['scheduled viewer', 'viewer', 'scheduler', 'editor', 'administrator']
const level = v => {
  const l = String(v ?? '').trim().toLowerCase().replace(/_/g, ' ')
  return LEVELS.includes(l) ? l : ''
}
const idOf = (...vs) => { const v = vs.find(x => x !== null && x !== undefined && x !== ''); return v === undefined ? '' : String(v) }
const parentOf = d => idOf(d?.relationships?.parent?.data?.id, d?.attributes?.parent_id)

// The YA service type's folders, nearest first (e.g. Venture YA, then any
// folder above it). Cached an hour; a failed lookup isn't cached.
let _folders = null   // { at, ids }
async function typeFolders() {
  if (_folders && Date.now() - _folders.at < FOLDER_MS) return _folders.ids
  try {
    const ids = []
    const type = await pcoFetch(`${base()}?include=path`)
    let parent = parentOf(type.data)
    while (parent && !ids.includes(parent) && ids.length < 10) {
      ids.push(parent)
      parent = parentOf((await pcoFetch(`/services/v2/folders/${parent}`)).data)
    }
    // If Planning Center doesn't give the parent folder, go by the service
    // type's path ("Venture YA" › "Venture YA Services"): each folder named
    // there, nearest first, when exactly one folder has that name.
    const path = (type.included || []).find(i => i.type === 'ServiceTypePath')?.attributes?.path || []
    if (!ids.length && path.length > 1) {
      const { data: all } = await pcoFetchAll('/services/v2/folders?per_page=100')
      for (const name of path.slice(0, -1).reverse()) {
        const same = all.filter(f => String(f.attributes?.name || '').trim() === String(name).trim())
        if (same.length === 1) ids.push(String(same[0].id))
      }
    }
    _folders = { at: Date.now(), ids }
    return ids
  } catch (err) {
    console.error('services: service type folders unavailable:', err.message)
    return []
  }
}

// The levels set on one person for a folder or a service type.
async function specificLevels(id) {
  try {
    const { data } = await pcoFetchAll(`/services/v2/people/${id}/service_permissions?per_page=100`)
    return data.map(p => ({
      level:    level(p.attributes?.level),
      typeId:   idOf(p.attributes?.service_type_id, p.relationships?.service_type?.data?.id),
      folderId: idOf(p.attributes?.service_folder_id, p.relationships?.service_folder?.data?.id, p.relationships?.folder?.data?.id),
    })).filter(p => p.level)
  } catch (err) {
    console.error('services: service permissions unavailable for', id, err.message)
    return []
  }
}

// The org-wide level, the one on the person themselves.
async function orgLevel(id) {
  try {
    const { data } = await pcoFetch(`/services/v2/people/${id}`)
    return level(data?.attributes?.permissions)
  } catch { return '' }   // not in Services, or Planning Center didn't answer
}

export function effectiveLevel(org, specific, typeId, folders) {
  const onType = specific.find(p => p.typeId === String(typeId))
  if (onType) return { level: onType.level, from: 'service type' }
  for (const f of folders) {
    const onFolder = specific.find(p => p.folderId === f)
    if (onFolder) return { level: onFolder.level, from: `folder ${f}` }
  }
  return { level: org, from: 'org-wide' }
}

const _permissions = new Map()   // pcoId → { at, level }
export function forgetServicesLevels() { _permissions.clear(); _folders = null }   // tests
async function servicesLevel(id) {
  const hit = _permissions.get(id)
  if (hit && Date.now() - hit.at < EDIT_MS) return hit.level
  const [org, specific, folders] = await Promise.all([orgLevel(id), specificLevels(id), typeFolders()])
  const { level: lvl, from } = effectiveLevel(org, specific, TYPE(), folders)
  if (from !== 'org-wide' && lvl !== org) {
    console.log(`services: person ${id} is ${lvl || 'none'} on YA services (from ${from}; org-wide ${org || 'none'})`)
  }
  _permissions.set(id, { at: Date.now(), level: lvl })
  return lvl
}
export async function canEditServices(user, admin = false) {
  if (!user || user.role === 'viewer') return false
  if (admin) return true
  return /^(editor|administrator)$/.test(await servicesLevel(String(user.id)))
}
// Who may put people on a team: Toolkit admins, and leaders who are
// Schedulers (or higher) for the YA service type in Planning Center Services,
// the level that can schedule people there (same rules as above).
export async function canScheduleServices(user, admin = false) {
  if (!user || user.role === 'viewer') return false
  if (admin) return true
  return /^(scheduler|editor|administrator)$/.test(await servicesLevel(String(user.id)))
}

let _personCategory = null   // { at, id }
async function personCategoryId() {
  if (_personCategory && Date.now() - _personCategory.at < 60 * 60_000) return _personCategory.id
  const { data } = await pcoFetchAll(`${base()}/item_note_categories?per_page=100`)
  const cat = data.find(c => /^person$/i.test(String(c.attributes?.name || '').trim()))
  _personCategory = { at: Date.now(), id: cat?.id || null }
  return _personCategory.id
}

// DELETE answers 204 with no body, which pcoFetch would try to read as JSON.
async function pcoDelete(path) {
  const url = `https://api.planningcenteronline.com${path}`
  const r = await fetch(url, { method: 'DELETE', headers: { Authorization: authHeader() } })
  if (!r.ok) throw new Error(`PCO ${r.status} ${url}: ${(await r.text()).slice(0, 300)}`)
}

const MAX_LENGTH = 6 * 60 * 60   // seconds; 6 hours is plenty for one item
const clean = (v, max) => String(v ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max)

// changes and before: { title, length (seconds), note, person }. `before` is
// what the app showed; if Planning Center has changed since, nothing is saved
// and this throws 'changed' so the app can show the newer version.
export async function updateItem(planId, itemId, changes = {}, before = null) {
  if (!/^\d+$/.test(String(planId)) || !/^\d+$/.test(String(itemId))) throw new Error('bad item')
  const path = `${base()}/plans/${planId}/items/${itemId}`
  const res = await pcoFetch(`${path}?include=item_notes`)
  const item = res.data
  if (!item || item.attributes.item_type === 'header') throw new Error('bad item')
  const notes = itemNotesOf(item, res.included || [])
  const personNote = notes.find(isPersonNote) || null
  const now = {
    title:  item.attributes.title || '',
    length: item.attributes.length || 0,
    note:   (item.attributes.description || '').trim(),
    person: personNote?.content || '',
  }
  if (before) {
    const same = (k, a, b) => k === 'length' ? Number(a) === Number(b) : clean(a, 5000) === clean(b, 5000)
    if (!['title', 'length', 'note', 'person'].every(k => !(k in before) || same(k, before[k], now[k]))) {
      throw new Error('changed')
    }
  }

  const attrs = {}
  if ('title' in changes && item.attributes.item_type !== 'song') {
    const t = clean(changes.title, 200)
    if (!t) throw new Error('needs title')
    if (t !== now.title) attrs.title = t
  }
  if ('length' in changes) {
    const l = Math.round(Number(changes.length))
    if (!Number.isFinite(l) || l < 0 || l > MAX_LENGTH) throw new Error('bad length')
    if (l !== now.length) attrs.length = l
  }
  if ('note' in changes) {
    const d = clean(changes.note, 5000)
    if (d !== now.note) attrs.description = d
  }
  if (Object.keys(attrs).length) {
    await pcoFetch(path, { method: 'PATCH', body: JSON.stringify({ data: { type: 'Item', id: String(itemId), attributes: attrs } }) })
  }

  if ('person' in changes) {
    const p = clean(changes.person, 500)
    if (p !== now.person) {
      if (personNote && !p) {
        await pcoDelete(`${path}/item_notes/${personNote.id}`)
      } else if (personNote) {
        await pcoFetch(`${path}/item_notes/${personNote.id}`, {
          method: 'PATCH', body: JSON.stringify({ data: { type: 'ItemNote', id: personNote.id, attributes: { content: p } } }),
        })
      } else if (p) {
        await addPersonNote(path, p)
      }
    }
  }
  return { saved: true }
}

async function addPersonNote(itemPath, content) {
  const categoryId = await personCategoryId()
  if (!categoryId) throw new Error('no person category')
  await pcoFetch(`${itemPath}/item_notes`, {
    method: 'POST', body: JSON.stringify({ data: { type: 'ItemNote', attributes: { content, item_note_category_id: categoryId } } }),
  })
}

// A new plain item (not a song or header), right below afterId, or at the end
// of the plan. It takes afterId's place in the service (before, during or
// after), so its time follows the order like the items around it.
export async function addItem(planId, fields = {}, afterId = null) {
  if (!/^\d+$/.test(String(planId)) || (afterId != null && !/^\d+$/.test(String(afterId)))) throw new Error('bad item')
  const title = clean(fields.title, 200)
  if (!title) throw new Error('needs title')
  const length = Math.round(Number(fields.length || 0))
  if (!Number.isFinite(length) || length < 0 || length > MAX_LENGTH) throw new Error('bad length')
  const attributes = { title, length, description: clean(fields.note, 5000) }
  if (afterId != null) {
    const { data: after } = await pcoFetch(`${base()}/plans/${planId}/items/${afterId}`)
    if (!after) throw new Error('changed')
    attributes.sequence = Number(after.attributes.sequence) + 1
    attributes.service_position = after.attributes.service_position || 'during'
  }
  const { data } = await pcoFetch(`${base()}/plans/${planId}/items`, {
    method: 'POST', body: JSON.stringify({ data: { type: 'Item', attributes } }),
  })
  const person = clean(fields.person, 500)
  if (person) await addPersonNote(`${base()}/plans/${planId}/items/${data.id}`, person)
  return { id: String(data.id) }
}

// Removes one item from the plan. Planning Center has no undo for this, so the
// app asks first. `before` is what the app showed; if the item has changed or
// gone since, nothing is removed.
export async function deleteItem(planId, itemId, before = null) {
  if (!/^\d+$/.test(String(planId)) || !/^\d+$/.test(String(itemId))) throw new Error('bad item')
  const path = `${base()}/plans/${planId}/items/${itemId}`
  let item
  try { ({ data: item } = await pcoFetch(path)) } catch (e) {
    if (/^PCO 404/.test(e.message)) throw new Error('changed')
    throw e
  }
  if (!item || item.attributes.item_type === 'header') throw new Error('bad item')
  if (before && 'title' in before && clean(before.title, 200) !== clean(item.attributes.title, 200)) throw new Error('changed')
  await pcoDelete(path)
  return { deleted: true }
}

// Puts every item in the plan (headers included) in the order given. `before`
// is the order the app showed; if Planning Center's order or items have
// changed since, nothing moves.
export async function reorderItems(planId, ids = [], before = null) {
  if (!/^\d+$/.test(String(planId))) throw new Error('bad item')
  if (!Array.isArray(ids) || !ids.length || !ids.every(id => /^\d+$/.test(String(id)))) throw new Error('bad order')
  const wanted = ids.map(String)
  const { data } = await pcoFetchAll(`${base()}/plans/${planId}/items?per_page=100`)
  const now = data.sort((a, b) => a.attributes.sequence - b.attributes.sequence).map(i => String(i.id))
  if (before && (!Array.isArray(before) || before.map(String).join() !== now.join())) throw new Error('changed')
  if (new Set(wanted).size !== wanted.length || wanted.length !== now.length || !wanted.every(id => now.includes(id))) {
    throw new Error('changed')
  }
  if (wanted.join() === now.join()) return { moved: false }
  const url = `https://api.planningcenteronline.com${base()}/plans/${planId}/item_reorder`
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: authHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: { type: 'PlanItemReorder', attributes: { sequence: wanted } } }),
  })
  if (!r.ok) throw new Error(`PCO ${r.status} ${url}: ${(await r.text()).slice(0, 300)}`)
  // item_reorder changes only the order. An item moved into another part of
  // the service (say from after it up into it) also takes that part's
  // before / during / after marking, so its time shows (servicePosition.js).
  const changes = positionChanges(
    data.map(i => ({ id: String(i.id), type: i.attributes.item_type, position: i.attributes.service_position })),
    wanted,
  )
  for (const c of changes) {
    await pcoFetch(`${base()}/plans/${planId}/items/${c.id}`, {
      method: 'PATCH', body: JSON.stringify({ data: { type: 'Item', id: c.id, attributes: { service_position: c.position } } }),
    })
  }
  return { moved: true, positions: changes }
}

// ── Putting someone on an open spot ────────────────────────────────
// An open spot is a needed position on the plan: a team and a position name
// (like Band · Vocals). The people who could fill it are the people assigned
// to that position on the team in Planning Center (everyone on the team if
// nobody is assigned to the position), split into:
//   free: not on this service, not blocked out, didn't say no
//   on:   already on this service (any team)
//   out:  blocked out on the service date, or said no to this service
const sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()
const personName = p => (p?.attributes?.full_name || [p?.attributes?.first_name, p?.attributes?.last_name].filter(Boolean).join(' ') || '').trim()
const shortDate = d => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

// A few at a time, so a big team doesn't hit Planning Center's rate limit.
async function eachLimited(list, n, fn) {
  const out = new Array(list.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (next < list.length) { const i = next++; out[i] = await fn(list[i], i) }
  }))
  return out
}

const overlaps = (aStart, aEnd, bStart, bEnd) => new Date(aStart) < new Date(bEnd) && new Date(bStart) < new Date(aEnd)

// The person's blockout that covers [start, end], or null. Repeating
// blockouts are checked against the dates Planning Center generated for them.
export async function blockoutDuring(personId, start, end) {
  // No filter: a repeating blockout that started long ago still counts.
  const { data } = await pcoFetchAll(`/services/v2/people/${personId}/blockouts?per_page=100`)
  for (const b of data) {
    const a = b.attributes
    if (!a.repeat_frequency || a.repeat_frequency === 'no_repeat') {
      if (a.starts_at && a.ends_at && overlaps(a.starts_at, a.ends_at, start, end)) return { startsAt: a.starts_at, endsAt: a.ends_at }
      continue
    }
    if (a.repeat_until && a.repeat_until < String(start).slice(0, 10)) continue
    const { data: dates } = await pcoFetchAll(`/services/v2/people/${personId}/blockouts/${b.id}/blockout_dates?per_page=100`)
    const hit = dates.find(d => overlaps(d.attributes.starts_at_utc || d.attributes.starts_at, d.attributes.ends_at_utc || d.attributes.ends_at, start, end))
    if (hit) return { startsAt: hit.attributes.starts_at, endsAt: hit.attributes.ends_at, repeats: true }
  }
  return null
}

const outWhy = blockout => blockout.repeats
  ? 'Blocked out that day'
  : shortDate(blockout.startsAt) === shortDate(blockout.endsAt)
    ? `Blocked out ${shortDate(blockout.startsAt)}`
    : `Blocked out ${shortDate(blockout.startsAt)} to ${shortDate(blockout.endsAt)}`

// Who replies go to: the leader asking, if they lead this team; otherwise
// the team's first leader in Planning Center; otherwise nobody set (Planning
// Center then sends replies to whoever scheduled them).
async function respondsTo(teamId, userId) {
  const { data, included } = await pcoFetchAll(`/services/v2/teams/${teamId}/team_leaders?include=people&per_page=100`)
  const ids = data.map(l => l.relationships?.person?.data?.id).filter(Boolean)
  if (!ids.length) return null
  const id = ids.find(x => String(x) === String(userId)) || ids[0]
  let name = personName(included.find(i => i.type === 'Person' && i.id === id))
  if (!name) name = personName((await pcoFetch(`/services/v2/people/${id}`).catch(() => ({}))).data)
  return { id: String(id), name: name || 'the team leader' }
}

async function planWindow(planId) {
  const res = await pcoFetch(`${base()}/plans/${planId}?include=plan_times`)
  const main = mainTime(timesFor(res.data, res.included || []), res.data.attributes.sort_date)
  if (!main.startsAt) throw new Error('bad plan')
  const end = main.endsAt || new Date(new Date(main.startsAt).getTime() + 2 * 60 * 60_000).toISOString()
  return { startsAt: main.startsAt, endsAt: end }
}

export async function spotCandidates(planId, teamId, position, userId = null) {
  if (!/^\d+$/.test(String(planId)) || !/^\d+$/.test(String(teamId)) || !String(position || '').trim()) throw new Error('bad spot')
  const [needed, members, when] = await Promise.all([neededPositions(planId), roster(planId), planWindow(planId)])
  const spot = (needed || []).find(n => String(n.teamId) === String(teamId) && sameName(n.position, position))
  if (!spot) throw new Error('filled')
  if (new Date(when.startsAt) < new Date()) throw new Error('past')

  const [{ data, included }, leader] = await Promise.all([
    pcoFetchAll(`/services/v2/teams/${teamId}/person_team_position_assignments?include=person,team_position&per_page=100`),
    respondsTo(teamId, userId).catch(() => null),
  ])
  const positionOf = a => included.find(i => i.type === 'TeamPosition' && i.id === a.relationships?.team_position?.data?.id)
  const inPosition = data.filter(a => sameName(positionOf(a)?.attributes?.name, spot.position))
  const wholeTeam = !inPosition.length
  const seen = new Set()
  const people = (wholeTeam ? data : inPosition).map(a => a.relationships?.person?.data?.id).filter(Boolean)
    .filter(id => !seen.has(id) && seen.add(id))
    .map(id => {
      const p = included.find(i => i.type === 'Person' && i.id === id)
      return { personId: String(id), name: personName(p) || 'Someone', photo: realAvatar(p?.attributes?.photo_thumbnail_url) }
    })

  const onPlan = id => members.filter(m => String(m.personId) === String(id))
  const shaped = await eachLimited(people, 4, async p => {
    const mine = onPlan(p.personId)
    const going = mine.find(m => m.status !== 'declined')
    if (going) return { ...p, group: 'on', why: going.position ? `On this service: ${going.position}` : `On this service with ${going.team}` }
    const no = mine.find(m => m.status === 'declined')
    if (no) return { ...p, group: 'out', why: 'Said no to this service' }
    const blockout = await blockoutDuring(p.personId, when.startsAt, when.endsAt).catch(() => null)
    if (blockout) return { ...p, group: 'out', why: outWhy(blockout) }
    return { ...p, group: 'free', why: '' }
  })
  const order = { free: 0, on: 1, out: 2 }
  shaped.sort((a, b) => order[a.group] - order[b.group] || a.name.localeCompare(b.name))
  return {
    teamId: String(teamId), team: spot.team, position: spot.position, open: spot.quantity,
    startsAt: when.startsAt, wholeTeam, respondsTo: leader, people: shaped,
  }
}

// Asks one person to fill an open spot. They go on the plan as Unconfirmed,
// like scheduling them in Planning Center. sendNow: false pencils them in
// (Planning Center holds the request until someone sends it there); true
// asks Planning Center to send it now. Only someone the picker offered as
// free can be asked, and only while the spot is still open.
const MAX_NOTE = 1000
export async function schedulePerson(planId, spot = {}, userId = null) {
  const { teamId, position, personId } = spot
  if (!/^\d+$/.test(String(personId || ''))) throw new Error('bad spot')
  const list = await spotCandidates(planId, teamId, position, userId)
  const who = list.people.find(p => p.personId === String(personId))
  if (!who) throw new Error('not on team')
  if (who.group !== 'free') throw new Error('not free')
  const attributes = {
    person_id: Number(personId),
    team_id: Number(teamId),
    status: 'U',
    team_position_name: list.position,
    prepare_notification: !spot.sendNow,
  }
  const note = clean(spot.note, MAX_NOTE)
  if (note) attributes.notes = note
  if (list.respondsTo) attributes.responds_to_id = Number(list.respondsTo.id)
  const { data } = await pcoFetch(`${base()}/plans/${planId}/team_members`, {
    method: 'POST', body: JSON.stringify({ data: { type: 'PlanPerson', attributes } }),
  })
  return {
    memberId: String(data.id), personId: String(personId), name: who.name, position: list.position, team: list.team,
    startsAt: list.startsAt, sent: !!spot.sendNow,
  }
}

// Undo, for a request the Toolkit made moments ago: takes them off the plan.
// Only while they're still Unconfirmed and within a few minutes, so it can't
// remove someone who answered or was scheduled some other way.
const UNDO_MS = 3 * 60_000
export async function unschedulePerson(planId, memberId) {
  if (!/^\d+$/.test(String(planId)) || !/^\d+$/.test(String(memberId))) throw new Error('bad spot')
  const path = `${base()}/plans/${planId}/team_members/${memberId}`
  let m
  try { ({ data: m } = await pcoFetch(path)) } catch (e) {
    if (/^PCO 404/.test(e.message)) throw new Error('changed')
    throw e
  }
  const a = m?.attributes || {}
  if (a.status !== 'U' || !a.created_at || Date.now() - new Date(a.created_at).getTime() > UNDO_MS) throw new Error('changed')
  await pcoDelete(path)
  return { removed: true }
}

// ── Opening, changing and removing open spots ──────────────────────
// A needed position is Planning Center's "we still need N for this position
// on this team" on one plan. Schedulers can open more (a position the plan
// doesn't have yet, or more of one it has), change how many are open, or
// remove them. Planning Center keeps one needed position per team position,
// so opening more of a position that's already open raises its count.
const MAX_OPEN = 20
let _teams = null   // { at, data }
export async function teamPositions(fresh = false) {
  if (!fresh && _teams && Date.now() - _teams.at < 10 * 60_000) return _teams.data
  const { data, included } = await pcoFetchAll(`${base()}/teams?include=team_positions&per_page=100`)
  const positions = Object.fromEntries(included.filter(i => i.type === 'TeamPosition').map(p => [p.id, p.attributes]))
  const bySeq = (a, b) => (a.sequence ?? 9999) - (b.sequence ?? 9999) || a.name.localeCompare(b.name)
  const teams = data
    .filter(t => !t.attributes.archived_at && !t.attributes.deleted_at)
    .map(t => ({
      id: String(t.id),
      name: String(t.attributes.name || 'Team').trim(),
      // A split team schedules each service time on its own; the Toolkit
      // doesn't pick times, so those are left to Planning Center.
      split: t.attributes.schedule_to === 'time',
      positions: (t.relationships?.team_positions?.data || [])
        .map(r => positions[r.id] && { id: String(r.id), name: String(positions[r.id].name || '').trim(), sequence: positions[r.id].sequence })
        .filter(p => p && p.name)
        .sort(bySeq)
        .map(({ id, name }) => ({ id, name })),
    }))
    .filter(t => t.positions.length)
  _teams = { at: Date.now(), data: teams }
  return teams
}

const count = (v, min) => {
  const n = Number(v)
  if (!Number.isInteger(n) || n < min || n > MAX_OPEN) throw new Error('bad count')
  return n
}

async function stillAhead(planId) {
  const when = await planWindow(planId)
  if (new Date(when.startsAt) < new Date()) throw new Error('past')
}

async function neededNow(planId) {
  const needed = await neededPositions(planId)
  if (!needed) throw new Error('no access')
  return needed
}

const neededPath = (planId, id = '') => `${base()}/plans/${planId}/needed_positions${id ? `/${id}` : ''}`

async function setQuantity(planId, id, quantity) {
  await pcoFetch(neededPath(planId, id), {
    method: 'PATCH', body: JSON.stringify({ data: { type: 'NeededPosition', id: String(id), attributes: { quantity } } }),
  })
}

// spot: { teamId, positionId or position (its name), quantity }
export async function openSpots(planId, spot = {}) {
  const { teamId, positionId, position } = spot
  if (!/^\d+$/.test(String(planId)) || !/^\d+$/.test(String(teamId || ''))) throw new Error('bad spot')
  const quantity = count(spot.quantity ?? 1, 1)
  let team = (await teamPositions()).find(t => t.id === String(teamId))
  if (!team) team = (await teamPositions(true)).find(t => t.id === String(teamId))
  if (!team) throw new Error('bad spot')
  if (team.split) throw new Error('split')
  const pos = positionId
    ? team.positions.find(p => p.id === String(positionId))
    : team.positions.find(p => sameName(p.name, position))
  if (!pos) throw new Error('bad spot')
  const [, needed] = await Promise.all([stillAhead(planId), neededNow(planId)])
  const base_ = { teamId: team.id, team: team.name, position: pos.name }

  const existing = needed.find(n => String(n.teamId) === team.id && sameName(n.position, pos.name))
  if (existing) {
    const total = Math.min(existing.quantity + quantity, MAX_OPEN)
    await setQuantity(planId, existing.id, total)
    return { ...base_, neededId: String(existing.id), quantity: total, before: existing.quantity, added: total - existing.quantity }
  }

  const rel = { team: { data: { type: 'Team', id: team.id } }, team_position: { data: { type: 'TeamPosition', id: pos.id } } }
  let created
  try {
    created = await pcoFetch(neededPath(planId), {
      method: 'POST', body: JSON.stringify({ data: { type: 'NeededPosition', attributes: { quantity }, relationships: rel } }),
    })
  } catch (e) {
    if (!/^PCO 422/.test(e.message)) throw e
    // Some Planning Center endpoints take the ids as attributes instead.
    created = await pcoFetch(neededPath(planId), {
      method: 'POST', body: JSON.stringify({ data: { type: 'NeededPosition', attributes: { quantity, team_id: Number(team.id), team_position_id: Number(pos.id) } } }),
    })
  }
  return { ...base_, neededId: String(created?.data?.id || ''), quantity: created?.data?.attributes?.quantity || quantity, before: 0, added: quantity }
}

// quantity 0 removes the open spots. before: the count the app showed; if
// Planning Center has a different count now (someone filled a spot, or changed
// it there), nothing is saved.
export async function setSpotCount(planId, neededId, quantity, before = null) {
  if (!/^\d+$/.test(String(planId)) || !/^\d+$/.test(String(neededId || ''))) throw new Error('bad spot')
  const want = count(quantity, 0)
  const [, needed] = await Promise.all([stillAhead(planId), neededNow(planId)])
  const spot = needed.find(n => String(n.id) === String(neededId))
  if (!spot) throw new Error('changed')
  if (before != null && Number(before) !== spot.quantity) throw new Error('changed')
  const out = { teamId: String(spot.teamId || ''), team: spot.team, position: spot.position, neededId: String(spot.id), before: spot.quantity, quantity: want }
  if (want === spot.quantity) return out
  if (want === 0) await pcoDelete(neededPath(planId, spot.id))
  else await setQuantity(planId, spot.id, want)
  return out
}

// ── Answering a request to serve ───────────────────────────────────
// The signed-in leader answers their own request: accept or decline (with an
// optional reason for whoever the request replies to). Only their own, only
// while it's still waiting. First as the person's own answer (Planning
// Center's schedule accept/decline, the same as tapping it in Services, which
// tells the scheduler and, on a decline, can start the team's replacement
// flow). If Planning Center won't take that from the Toolkit's connection,
// the Toolkit sets the status on the plan instead, as a scheduler would.
const MAX_REASON = 500
const ANSWER = { accept: { status: 'C', word: 'confirmed' }, decline: { status: 'D', word: 'declined' } }

async function pcoPost(path, body) {
  const url = `https://api.planningcenteronline.com${path}`
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: authHeader(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  if (!res.ok) throw new Error(`PCO ${res.status} ${url}: ${(await res.text()).slice(0, 300)}`)
}

export async function answerAsk(planId, memberId, userId, response, reason = '') {
  if (!/^\d+$/.test(String(planId)) || !/^\d+$/.test(String(memberId)) || !ANSWER[response]) throw new Error('bad answer')
  const path = `${base()}/plans/${planId}/team_members/${memberId}`
  let m
  try { ({ data: m } = await pcoFetch(path)) } catch (e) {
    if (/^PCO 404/.test(e.message)) throw new Error('changed')
    throw e
  }
  if (String(m?.relationships?.person?.data?.id) !== String(userId)) throw new Error('not yours')
  if (m.attributes?.status !== 'U') throw new Error('changed')
  const why = response === 'decline' ? clean(reason, MAX_REASON) : ''

  let via = 'schedule'
  try {
    await pcoPost(`/services/v2/people/${userId}/schedules/${memberId}/${response}`,
      why ? { data: { type: 'Schedule', attributes: { reason: why } } } : null)
  } catch (e) {
    if (!/^PCO (403|404|405|422)/.test(e.message)) throw e
    console.error('services: schedule answer refused, setting the status instead:', e.message)
    via = 'status'
    await pcoFetch(path, {
      method: 'PATCH',
      body: JSON.stringify({ data: { type: 'PlanPerson', id: String(memberId), attributes: {
        status: ANSWER[response].status, ...(why ? { decline_reason: why } : {}),
      } } }),
    })
  }
  return { memberId: String(memberId), status: ANSWER[response].word, via }
}

// Where one request to serve stands now, for the emailed answer page
// (_lib/serveEmail.js): { status: 'C' | 'U' | 'D' } or { gone: true }.
export async function askState(planId, memberId) {
  if (!/^\d+$/.test(String(planId)) || !/^\d+$/.test(String(memberId))) throw new Error('bad answer')
  try {
    const { data: m } = await pcoFetch(`${base()}/plans/${planId}/team_members/${memberId}`)
    return { status: m?.attributes?.status || '', note: m?.attributes?.notes || '' }
  } catch (e) {
    if (/^PCO 404/.test(e.message)) return { gone: true }
    throw e
  }
}

// ── Bumping a request ──────────────────────────────────────────────
// A scheduler nudges someone who hasn't answered (meta.js sends the push
// through _lib/serveAsks.js). Only a request that's been sent and is still
// waiting, on a service that hasn't happened yet.
export async function bumpTarget(planId, memberId) {
  if (!/^\d+$/.test(String(planId)) || !/^\d+$/.test(String(memberId))) throw new Error('bad member')
  const [{ data: m, included = [] }, when] = await Promise.all([
    pcoFetch(`${base()}/plans/${planId}/team_members/${memberId}?include=team`).catch(e => {
      if (/^PCO 404/.test(e.message)) throw new Error('changed')
      throw e
    }),
    planBasics(planId),
  ])
  const a = m?.attributes || {}
  const personId = m?.relationships?.person?.data?.id
  if (!personId || a.status !== 'U') throw new Error('changed')
  if (a.prepare_notification && !a.notification_sent_at) throw new Error('not sent')
  if (when?.startsAt && new Date(when.startsAt) < new Date()) throw new Error('past')
  const team = included.find(i => i.type === 'Team')?.attributes?.name || ''
  return {
    memberId: String(memberId), personId: String(personId), name: a.name || 'Someone',
    team, position: a.team_position_name || '', planId: String(planId), startsAt: when?.startsAt || null,
  }
}

// ── Removing someone from their spot ───────────────────────────────
// A scheduler takes someone off a service (any answer: waiting, confirmed or
// declined), like deleting them from the plan in Planning Center. reopen
// (the default) leaves their position open on the team afterward, unless
// Planning Center already reopened it by itself.
const openCount = (needed, teamId, position) =>
  (needed || []).filter(n => String(n.teamId) === String(teamId) && sameName(n.position, position))
    .reduce((t, n) => t + (n.quantity || 0), 0)

export async function removeMember(planId, memberId, { reopen = true } = {}) {
  if (!/^\d+$/.test(String(planId)) || !/^\d+$/.test(String(memberId))) throw new Error('bad member')
  await stillAhead(planId)
  const path = `${base()}/plans/${planId}/team_members/${memberId}`
  let m
  try { ({ data: m } = await pcoFetch(`${path}?include=team`)) } catch (e) {
    if (/^PCO 404/.test(e.message)) throw new Error('changed')
    throw e
  }
  const a = m?.attributes || {}
  const teamId = m?.relationships?.team?.data?.id || null
  const position = a.team_position_name || ''
  const out = { memberId: String(memberId), name: a.name || 'Someone', position, teamId: teamId ? String(teamId) : null, reopened: false }
  const before = reopen && teamId && position ? await neededPositions(planId) : null
  await pcoDelete(path)
  if (!before) return out
  try {
    const after = await neededPositions(planId)
    if (after && openCount(after, teamId, position) > openCount(before, teamId, position)) return { ...out, reopened: true }
    const spot = await openSpots(planId, { teamId, position, quantity: 1 })
    return { ...out, reopened: true, neededId: spot.neededId }
  } catch (e) {
    console.error('services: removed, but could not reopen the spot:', e.message)
    return out
  }
}
