// Planning Center Services, read-only, for the Services tab.
//
//   upcomingServices(userId, 'upcoming' | 'past') → [{ id, startsAt, title, scheduled, confirmed, open, me }]
//   serviceDetail(planId, userId) → { id, startsAt, endsAt, times, sections, team, needed, people }
//   canEditServices(user) → may this person change a service order from the Toolkit
//   updateItem(planId, itemId, changes, before) → saves one item's details
//   addItem(planId, fields, afterId) → adds an item (below afterId, or at the end)
//   deleteItem(planId, itemId, before) → removes one item
//   reorderItems(planId, ids, before) → puts the plan's items in a new order
//
// The only writes are these four: one service order item at a time (its
// title, length, notes (its description) and "Person" note), and the order. Plans come from the one service type
// in ministry.config.js (MINISTRY.pco.services.serviceType).
import { pcoFetch, pcoFetchAll, authHeader } from './pco.js'
import { peopleById } from './person.js'
import { MINISTRY } from '../../ministry.config.js'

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
      photo:    m.attributes.photo_thumbnail || null,
      teamId:   teamId || null,
      team:     teams[teamId]?.name || 'Team',
      teamSeq:  teams[teamId]?.sequence ?? 999,
    }
  })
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
      team:     teams[n.relationships?.team?.data?.id] || '',
    }))
  } catch (err) {
    console.error('services: needed positions unavailable:', err.message)
    return null
  }
}

const myRole = (members, userId) => {
  const mine = members.filter(m => String(m.personId) === String(userId) && m.status !== 'declined')
  return mine.length ? { positions: mine.map(m => m.position).filter(Boolean), confirmed: mine.every(m => m.status === 'confirmed') } : null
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
      current = { title: item.title, items: [] }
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

export async function serviceDetail(planId, userId, canEdit = false) {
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
    times:     times.map(t => ({ name: t.attributes.name || '', type: t.attributes.time_type, startsAt: t.attributes.starts_at, endsAt: t.attributes.ends_at })),
    sections:  buildSections(items, main.startsAt),
    // Every item in order, headers included, for moving items around.
    order:     items.map(i => ({ id: i.id, type: i.type, title: i.title })),
    team:      members.sort((a, b) => a.teamSeq - b.teamSeq || a.team.localeCompare(b.team)),
    needed,
    me:        myRole(members, userId),
    people,
    pcoUrl:    plan.links?.html || null,
  }
}

// ── Editing one item ───────────────────────────────────────────────
// Who may edit: Toolkit admins, and leaders whose own Planning Center Services
// permission is Editor or Administrator (the levels that can edit a service
// order in Planning Center). Viewers never can. Writes go through the
// Toolkit's own Planning Center connection.
const EDIT_MS = 5 * 60_000
const _editors = new Map()   // pcoId → { at, ok }
export async function canEditServices(user, admin = false) {
  if (!user || user.role === 'viewer') return false
  if (admin) return true
  const id = String(user.id)
  const hit = _editors.get(id)
  if (hit && Date.now() - hit.at < EDIT_MS) return hit.ok
  let ok = false
  try {
    const { data } = await pcoFetch(`/services/v2/people/${id}`)
    ok = /^(editor|administrator)$/i.test(String(data?.attributes?.permissions || '').trim())
  } catch { ok = false }   // not in Services, or Planning Center didn't answer
  _editors.set(id, { at: Date.now(), ok })
  return ok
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
  return { moved: true }
}
