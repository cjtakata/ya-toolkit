import { requireAuth, isAdmin } from './_lib/auth.js'
import { getFieldOptions, FIELD } from './_lib/pco.js'
import { upcomingServices, serviceDetail, canEditServices, updateItem, addItem, deleteItem, reorderItems } from './_lib/services.js'

// GET /api/meta → the Crew and YA Status options, straight from PCO, so the
// pickers always match what /api/person will accept.
//
// The Services tab reads through here too, so the app keeps to Vercel Hobby's
// 12 serverless functions (api/_lib/services.js):
// GET /api/meta?services=1[&fresh=1]  → upcoming YA services
// GET /api/meta?services=past[&fresh=1] → the last 10, newest first
// GET /api/meta?plan=<id>[&fresh=1]   → one service: order, team, open spots, canEdit
// PATCH  /api/meta?plan=<id>&item=<id>  { changes, before } → save one order item's
//   title, length, notes and Person note
// POST   /api/meta?plan=<id>  { fields, afterId } → add an item below afterId (or at the end)
// DELETE /api/meta?plan=<id>&item=<id>  { before } → remove one item
// PUT    /api/meta?plan=<id>  { ids, before } → put the items in a new order
//   (all four for Services editors only; see canEditServices)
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

  const { services, plan, item, fresh } = req.query || {}
  if (plan && (req.method === 'PATCH' || req.method === 'DELETE') && item) return changeOrder(req, res, user, String(plan), String(item))
  if (plan && (req.method === 'POST' || req.method === 'PUT') && !item) return changeOrder(req, res, user, String(plan), null)
  if (req.method !== 'GET') return res.status(405).json({ error: 'Not allowed' })
  if (services || plan) {
    res.setHeader('Cache-Control', 'private, no-store')
    try {
      const data = plan
        ? await cached(`plan:${plan}:${user.id}`, !!fresh, async () =>
            serviceDetail(String(plan), user.id, await canEditServices(user, isAdmin(user))))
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
      ? await addItem(plan, body.fields || {}, body.afterId ?? null)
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
    if (err.message === 'bad item' || err.message === 'bad length' || err.message === 'bad order') return res.status(400).json({ error: "That item can't be changed here." })
    if (/^PCO 40[13]/.test(err.message)) return res.status(502).json({ error: "Planning Center didn't let the Toolkit change this service." })
    return res.status(500).json({ error: "Couldn't save to Planning Center. Pull down to see what's there now." })
  }
}
