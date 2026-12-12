// Pushes about requests to serve: when someone is asked to serve on a YA
// service team, a push tells them a request is waiting on them.
//
//   askedNow(ask, askerName)  right after a leader asks someone from the
//                             Toolkit's Team tab with "Send the request now"
//   runServeAsks()            the daily 9 AM Pacific run (api/push.js, same
//                             cron as the overdue reminders): any request that's
//                             out and unanswered on the upcoming services and
//                             hasn't had a push yet, such as one made in
//                             Planning Center itself or a penciled-in one sent
//                             there later
//
// Each request gets one push, ever (firstTime on its Planning Center plan
// person id), and only people who turned on notifications in the Toolkit get
// one. A request made during quiet hours (9 PM to 8 AM Pacific) waits for the
// 9 AM run. Penciled-in requests that haven't been sent don't get a push: the
// person hasn't been asked yet. Answering still happens in Planning Center.
import { openAsks } from './services.js'
import { pushReady, pushTo, devicesFor, firstTime, startLog, saveLog } from './push.js'
import { inQuietHours } from './texting.js'
import { MINISTRY } from '../../ministry.config.js'

const TZ = MINISTRY.pco.services?.timeZone || MINISTRY.texting.quietHours.timeZone

export const dayOf = iso => iso
  ? new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: TZ })
  : 'an upcoming service'

const spotOf = a => [a.team, a.position].filter(Boolean).join(' · ') || 'a team'

// ask: { memberId, personId, name, team, position, planId, startsAt }
export function askMessage(ask, askerName = '') {
  const who = (askerName || '').split(' ')[0]
  return {
    title: "You're asked to serve",
    body: `${who ? `${who} asked you to serve` : "You've been asked to serve"} on ${spotOf(ask)}, ${dayOf(ask.startsAt)}. Answer in Planning Center.`,
    url: `/people#/services/${ask.planId}/team`,
    tag: `serve-${ask.memberId}`,
    summary: `Asked to serve: ${ask.name || 'Someone'} on ${spotOf(ask)}, ${dayOf(ask.startsAt)}`,
  }
}

const realDeps = { openAsks, pushReady, pushTo, devicesFor, firstTime, saveLog, inQuietHours }

async function send(ask, askerName, d, logDetail) {
  const msg = askMessage(ask, askerName)
  const log = startLog('serve', msg.summary, { planId: String(ask.planId), memberId: String(ask.memberId) })
  const reached = await d.pushTo(ask.personId, {
    title: msg.title, body: msg.body, url: msg.url, tag: msg.tag,
    log, logName: ask.name, logDetail,
  })
  await d.saveLog(log).catch(err => console.error('notification log failed:', err.message))
  return reached
}

// Right after a request goes out from the Toolkit.
export async function askedNow(ask, askerName = '', deps = {}) {
  const d = { ...realDeps, ...deps }
  if (!d.pushReady() || !ask?.personId || !ask?.memberId) return { skipped: 'push-off' }
  if (d.inQuietHours()) return { skipped: 'quiet-hours' }   // the 9 AM run sends it
  if (!(await d.devicesFor(ask.personId)).length) return { skipped: 'no-devices' }
  if (!(await d.firstTime(`serve-${ask.memberId}`, { personId: String(ask.personId) }))) return { skipped: 'already-pushed' }
  return { reached: await send(ask, askerName, d, 'asked from the Toolkit') }
}

// The daily catch-up. Runs inside runOverdue's 9 AM check (api/push.js).
export async function runServeAsks({ deps = {} } = {}) {
  const d = { ...realDeps, ...deps }
  if (!d.pushReady()) return { skipped: 'push-off' }
  const asks = await d.openAsks()
  const sent = []
  for (const ask of asks) {
    // Only people with the Toolkit's notifications on; nobody else is marked,
    // so a leader who turns them on later still hears about an open request.
    if (!(await d.devicesFor(ask.personId)).length) continue
    if (!(await d.firstTime(`serve-${ask.memberId}`, { personId: ask.personId }))) continue
    const reached = await send(ask, '', d, 'asked in Planning Center').catch(err => {
      console.error('serve push failed:', ask.personId, err.message); return 0
    })
    sent.push({ memberId: ask.memberId, name: ask.name, spot: spotOf(ask), reached })
  }
  return { open: asks.length, pushed: sent }
}
