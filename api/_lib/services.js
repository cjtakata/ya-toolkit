// Planning Center Services, read-only, for the Services tab.
//
//   upcomingServices(userId, 'upcoming' | 'past') → [{ id, startsAt, title, scheduled, confirmed, open, me }]
//   serviceDetail(planId, userId) → { id, startsAt, endsAt, times, sections, team, needed, people }
//
// Nothing here writes to Planning Center. Plans come from the one service type
// in ministry.config.js (MINISTRY.pco.services.serviceType).
import { pcoFetch, pcoFetchAll } from './pco.js'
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
function shapeItem(i, included) {
  const a = i.attributes
  const arrangementId = i.relationships?.arrangement?.data?.id
  const arrangement = arrangementId && included.find(x => x.type === 'Arrangement' && x.id === arrangementId)
  return {
    id:       i.id,
    type:     a.item_type,                 // song · header · item · media
    title:    a.title || '',
    note:     (a.description || '').trim(),
    key:      a.key_name || null,
    length:   a.length || 0,               // seconds
    position: a.service_position,          // pre · during · post
    arrangement: arrangement?.attributes?.name || null,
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

export async function serviceDetail(planId, userId) {
  if (!/^\d+$/.test(String(planId))) throw new Error('bad plan')
  const [planRes, itemsRes, members, needed] = await Promise.all([
    pcoFetch(`${base()}/plans/${planId}?include=plan_times`),
    pcoFetchAll(`${base()}/plans/${planId}/items?include=arrangement&per_page=100`),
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
    times:     times.map(t => ({ name: t.attributes.name || '', type: t.attributes.time_type, startsAt: t.attributes.starts_at, endsAt: t.attributes.ends_at })),
    sections:  buildSections(items, main.startsAt),
    team:      members.sort((a, b) => a.teamSeq - b.teamSeq || a.team.localeCompare(b.team)),
    needed,
    me:        myRole(members, userId),
    people,
    pcoUrl:    plan.links?.html || null,
  }
}
