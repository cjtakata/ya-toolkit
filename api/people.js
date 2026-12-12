import { requireAuth, isAdmin } from './_lib/auth.js'
import { loadYaPeople, peopleById } from './_lib/person.js'
import { withVisits, visitIndex, checkinDays, historyStart, checkinTimes } from './_lib/visits.js'

// GET /api/people[?fresh=1] → everyone on the YA list (see loadYaPeople),
// each with `visits`: their check-in dates, newest first (_lib/visits.js).
//
// Admins only (the Attendance screen):
// GET /api/people?checkins=1            → { historyStart, days: [{ date, people: [{ id, name, onList, recorded }] }] }
//                                         every day anyone checked in, newest first, including
//                                         people without a YA Status (onList: false)
// GET /api/people?checkins=1&date=yyyy-mm-dd → { date, times: { personId: ISO time } }

// Short in-memory cache so several leaders opening the app doesn't hammer PCO.
// A tap on the app's "Updated …" line asks for ?fresh=1; its automatic
// refreshes use this cache. The app applies its own saves locally.
let _cache = null, _cacheAt = 0
const CACHE_MS = 30_000

export default async function handler(req, res) {
  const user = await requireAuth(req, res)
  if (!user) return

  if (req.query?.checkins) {
    if (!isAdmin(user)) return res.status(403).json({ error: 'Only YA admins can see this.' })
    res.setHeader('Cache-Control', 'private, no-store')
    try {
      return res.json(req.query.date ? await timesOn(String(req.query.date)) : await checkins(!!req.query.fresh))
    } catch (err) {
      if (err.message === 'bad date') return res.status(400).json({ error: 'Bad date' })
      console.error('people.js checkins error:', err)
      return res.status(500).json({ error: "Couldn't load check-ins" })
    }
  }

  try {
    if (!_cache || Date.now() - _cacheAt > CACHE_MS || req.query?.fresh) {
      _cache = await withVisits(await loadYaPeople())
      _cacheAt = Date.now()
    }
    res.setHeader('Cache-Control', 'private, no-store')
    res.json(_cache)
  } catch (err) {
    console.error('people.js error:', err)
    res.status(500).json({ error: "Couldn't load people from Planning Center" })
  }
}

// Who checked in each day. Names come from the YA list, plus a lookup for
// anyone who checked in without a YA Status.
let _days = null, _daysAt = 0
const DAYS_MS = 60_000
async function checkins(fresh) {
  if (_days && !fresh && Date.now() - _daysAt < DAYS_MS) return _days
  const [people, index] = await Promise.all([loadYaPeople(), visitIndex()])
  const byId = Object.fromEntries(people.map(p => [String(p.id), p]))
  const days = checkinDays(index, people)
  const missing = [...new Set(days.flatMap(d => d.people.map(x => x.id)).filter(id => !byId[id]))]
  const others = missing.length ? await peopleById(missing).catch(() => ({})) : {}
  _days = {
    historyStart: historyStart(index),
    days: days.map(d => ({
      date: d.date,
      people: d.people.map(x => {
        const p = byId[x.id] || others[x.id]
        return { id: x.id, name: p?.name || 'Unknown person', onList: !!byId[x.id], recorded: x.recorded }
      }).sort((a, b) => a.name.localeCompare(b.name)),
    })),
  }
  _daysAt = Date.now()
  return _days
}

async function timesOn(date) {
  const index = await visitIndex()
  const ids = Object.keys(index).filter(id => index[id].has(date))
  return { date, times: await checkinTimes(date, ids) }
}
