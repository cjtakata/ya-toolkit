import { requireAuth } from './_lib/auth.js'
import { getFieldOptions, FIELD } from './_lib/pco.js'
import { upcomingServices, serviceDetail } from './_lib/services.js'

// GET /api/meta → the Crew and YA Status options, straight from PCO, so the
// pickers always match what /api/person will accept.
//
// The Services tab reads through here too, so the app keeps to Vercel Hobby's
// 12 serverless functions (api/_lib/services.js; read-only):
// GET /api/meta?services=1[&fresh=1]  → upcoming YA services
// GET /api/meta?services=past[&fresh=1] → the last 10, newest first
// GET /api/meta?plan=<id>[&fresh=1]   → one service: order, team, open spots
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
  const user = await requireAuth(req, res)
  if (!user) return

  const { services, plan, fresh } = req.query || {}
  if (services || plan) {
    res.setHeader('Cache-Control', 'private, no-store')
    try {
      const data = plan
        ? await cached(`plan:${plan}:${user.id}`, !!fresh, () => serviceDetail(String(plan), user.id))
        : services === 'past'
          ? await cached(`past:${user.id}`, !!fresh, () => upcomingServices(user.id, 'past'))
          : await cached(`list:${user.id}`, !!fresh, () => upcomingServices(user.id))
      return res.json(data)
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
