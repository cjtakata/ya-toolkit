// Emails about requests to serve. Planning Center doesn't send its scheduling
// email when a request is made through its API, so when a leader asks someone
// from the Toolkit's Team tab with "Send the request now", the Toolkit emails
// the request itself:
//
//   emailAsk(ask, askerName)   right after the request is made (api/meta.js).
//                              To the person's primary email in Planning
//                              Center People, through Resend (the same
//                              service as the sign-in emails). Skipped when
//                              Resend isn't set up or they have no email.
//   answerPage(req, res)       the page the email's Accept and Decline buttons
//                              open, at /serve (vercel.json sends it to
//                              /api/meta?serve=1). No Toolkit sign-in: a
//                              signed link names the one request, and only
//                              that person's own request can be answered.
//
// Opening the link changes nothing: the page asks them to tap Accept or
// Decline (a form post), so a mail app or a link scanner that opens links
// can't answer for them. The answer goes through answerAsk (services.js), the
// same as Accept / Decline on the service page, and only while the request is
// still waiting.
import { SignJWT, jwtVerify } from 'jose'
import { secret } from './auth.js'
import { pcoFetch } from './pco.js'
import { answerAsk, askState, planBasics } from './services.js'
import { dayOf } from './serveAsks.js'
import { MINISTRY } from '../../ministry.config.js'

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const spotOf = a => [a.team, a.position].filter(Boolean).join(' · ') || 'a team'
const firstOf = name => String(name || '').trim().split(/\s+/)[0] || ''
const appUrl = () => (process.env.APP_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')).trim().replace(/\/+$/, '')
const DAY_MS = 24 * 60 * 60_000
const MAX_REASON = 500
const SVC = MINISTRY.pco.services || {}
const TZ = SVC.timeZone || 'America/Los_Angeles'
const PLACE = SVC.location || ''

// "Thursday, January 21" and "7:00 – 9:00 PM", in the service's own time zone.
export function whenOf(startsAt, endsAt) {
  const s = new Date(startsAt || '')
  if (!startsAt || Number.isNaN(+s)) return { day: 'An upcoming service', time: '' }
  const day = s.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: TZ })
  const t = d => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ })
  const e = new Date(endsAt || '')
  if (!endsAt || Number.isNaN(+e) || e <= s) return { day, time: t(s) }
  const [a, b] = [t(s), t(e)]
  const same = a.slice(-2) === b.slice(-2)
  return { day, time: `${same ? a.slice(0, -3) : a} – ${b}` }
}

// Everything the email and the page show about one request, in order.
// d: { title, startsAt, endsAt, team, position, byName }
function details(d) {
  const w = whenOf(d.startsAt, d.endsAt)
  return [
    ['Service', d.title || MINISTRY.shortName],
    ['Date', w.day],
    ['Time', w.time],
    ['Where', PLACE],
    ['Team', d.team],
    ['Position', d.position],
    ['Asked by', d.byName],
  ].filter(([, v]) => v)
}

// ── The link ──────────────────────────────────────────────────────
// Good until a day after the service (or 60 days when the date is unknown).
export async function serveToken(ask, d = realDeps) {
  const start = Date.parse(ask.startsAt || '')
  const exp = Math.floor(((Number.isFinite(start) ? start + DAY_MS : d.now() + 60 * DAY_MS)) / 1000)
  return d.sign({
    typ: 'serve', plan: String(ask.planId), member: String(ask.memberId), person: String(ask.personId),
    name: ask.name || '', team: ask.team || '', position: ask.position || '', startsAt: ask.startsAt || '',
    endsAt: ask.endsAt || '', title: String(ask.title || '').slice(0, 120),
    by: firstOf(ask.askedBy), byName: String(ask.askedBy || '').trim().slice(0, 80),
  }, exp)
}

export async function readServeToken(token, d = realDeps) {
  if (!token || typeof token !== 'string' || token.length > 2000) throw new Error('bad link')
  let p
  try { p = await d.verify(token) } catch { throw new Error('bad link') }
  if (p?.typ !== 'serve' || !/^\d+$/.test(p.plan || '') || !/^\d+$/.test(p.member || '') || !/^\d+$/.test(p.person || '')) throw new Error('bad link')
  return p
}

const linkFor = (token, answer) => `${appUrl()}/serve?t=${encodeURIComponent(token)}&a=${answer}`

// ── The email ─────────────────────────────────────────────────────
// Built with tables and inline styles, since mail apps drop <style> and flexbox.
const INK = '#1a1d23', MUTED = '#6b7280', LINE = '#e2e6ea', BG = '#f8f9fb', INDIGO = '#4f46e5', INDIGO_BG = '#eef2ff', INDIGO_INK = '#3730a3'
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

// ask: { memberId, personId, name, team, position, planId, startsAt, endsAt, title, note }
export function askEmail(ask, askerName, links) {
  const first = firstOf(ask.name) || 'there'
  const who = firstOf(askerName)
  const w = whenOf(ask.startsAt, ask.endsAt)
  const short = dayOf(ask.startsAt)
  const asked = `${who ? `${who} asked you` : "You've been asked"} to serve on ${spotOf(ask)}, ${short}.`
  const note = String(ask.note || '').trim()
  const rows = details({ ...ask, byName: String(askerName || '').trim() })
  const logo = appUrl() ? `${appUrl()}/icon-192.png` : ''

  const row = ([k, v], i) => `<tr>
      <td style="padding:10px 0;${i ? `border-top:1px solid ${LINE};` : ''}font-size:13px;color:${MUTED};width:96px;vertical-align:top;">${esc(k)}</td>
      <td style="padding:10px 0;${i ? `border-top:1px solid ${LINE};` : ''}font-size:15px;color:${INK};font-weight:600;vertical-align:top;">${esc(v)}</td></tr>`
  const btn = (href, label, bg, fg, border) =>
    `<td style="padding:0 4px;" width="50%"><a href="${esc(href)}" style="display:block;padding:14px 0;border-radius:10px;background:${bg};color:${fg};border:1px solid ${border};font-family:${FONT};font-weight:700;font-size:16px;text-align:center;text-decoration:none;">${label}</a></td>`

  return {
    subject: `Can you serve ${short}?`,
    text:
      `Hey ${first},\n\n${asked}\n\n` +
      rows.map(([k, v]) => `${k}: ${v}`).join('\n') + '\n\n' +
      (note ? `Note${who ? ` from ${who}` : ''}: ${note}\n\n` : '') +
      `Accept: ${links.accept}\nDecline: ${links.decline}\n\n` +
      `You can also answer in Planning Center.\n\n${MINISTRY.shortName}`,
    html: `<!doctype html><html><body style="margin:0;padding:0;background:${BG};">
<div style="display:none;max-height:0;overflow:hidden;">${esc(asked)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BG};font-family:${FONT};">
  <tr><td align="center" style="padding:28px 14px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;">
      <tr><td style="padding:0 4px 16px;">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          ${logo ? `<td style="padding-right:10px;"><img src="${esc(logo)}" width="36" height="36" alt="YA" style="display:block;border-radius:9px;"></td>` : ''}
          <td style="font-size:14px;font-weight:700;color:${INK};">${esc(MINISTRY.shortName)}</td>
        </tr></table>
      </td></tr>
      <tr><td style="background:#ffffff;border:1px solid ${LINE};border-radius:14px;padding:26px 22px;">
        <p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.6px;text-transform:uppercase;color:${INDIGO};">Request to serve</p>
        <h1 style="margin:0 0 10px;font-size:24px;line-height:1.25;font-weight:800;color:${INK};">Hey ${esc(first)}, can you serve on ${esc(w.day)}?</h1>
        <p style="margin:0 0 18px;font-size:15px;line-height:1.55;color:#444;">${esc(asked)}</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;">${rows.map(row).join('')}</table>
        ${note ? `<div style="margin:0 0 20px;padding:12px 14px;background:${INDIGO_BG};border-radius:10px;">
          <p style="margin:0 0 4px;font-size:12px;font-weight:700;color:${INDIGO_INK};">${who ? `Note from ${esc(who)}` : 'Note'}</p>
          <p style="margin:0;font-size:14px;line-height:1.5;color:${INK};white-space:pre-line;">${esc(note)}</p></div>` : ''}
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 -4px;"><tr>
          ${btn(links.accept, 'Accept', INDIGO, '#ffffff', INDIGO)}${btn(links.decline, 'Decline', '#ffffff', '#b91c1c', LINE)}
        </tr></table>
      </td></tr>
      <tr><td style="padding:16px 6px 0;font-size:12px;line-height:1.6;color:#9ca3af;text-align:center;">
        You can also answer in Planning Center.<br>Sent from the ${esc(MINISTRY.shortName)} Toolkit.
      </td></tr>
    </table>
  </td></tr>
</table></body></html>`,
  }
}

// Their primary email in Planning Center People (or the first that isn't blocked).
export async function emailFor(personId, d = realDeps) {
  const { data = [] } = await d.pcoFetch(`/people/v2/people/${personId}/emails`)
  const ok = data.map(e => e.attributes || {}).filter(a => a.address && !a.blocked)
  return (ok.find(a => a.primary) || ok[0])?.address || ''
}

// The service's name and its start and end, read fresh from Planning Center.
// Missing pieces fall back to what the request already knows.
async function planFor(planId, d) {
  try { return await d.planBasics(planId) } catch { return {} }
}

// → { sent: true, to } | { skipped: 'mail-off' | 'no-email' | 'no-link' }
export async function emailAsk(ask, askerName = '', deps = {}) {
  const d = { ...realDeps, ...deps }
  if (!d.mailReady()) return { skipped: 'mail-off' }
  if (!ask?.personId || !ask?.memberId || !ask?.planId) return { skipped: 'no-email' }
  if (!appUrl() && !deps.link) return { skipped: 'no-link' }
  const [to, plan] = await Promise.all([emailFor(ask.personId, d), planFor(ask.planId, d)])
  if (!to) return { skipped: 'no-email' }
  const full = { ...ask, title: plan.title || '', startsAt: ask.startsAt || plan.startsAt || '', endsAt: plan.endsAt || '' }
  const token = await serveToken({ ...full, askedBy: askerName }, d)
  const link = deps.link || linkFor
  const msg = askEmail(full, askerName, { accept: link(token, 'accept'), decline: link(token, 'decline') })
  const r = await d.send({ to, ...msg })
  if (!r.ok) throw new Error(`email ${r.status}`)
  return { sent: true, to }
}

// ── The answer page ───────────────────────────────────────────────
const WORD = { C: 'accepted', D: 'declined' }

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex">
<meta name="theme-color" content="#f8f9fb">
<title>${esc(title)} · ${esc(MINISTRY.shortName)}</title>
<link rel="icon" type="image/png" href="/icon-192.png">
<style>
  *{box-sizing:border-box}
  body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f8f9fb;color:#1a1d23;-webkit-font-smoothing:antialiased}
  main{max-width:460px;margin:0 auto;padding:28px 18px calc(40px + env(safe-area-inset-bottom))}
  .brand{display:flex;align-items:center;gap:10px;margin:0 0 22px;font-size:14px;font-weight:700}
  .brand img{width:36px;height:36px;border-radius:9px;display:block}
  .eyebrow{margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.6px;text-transform:uppercase;color:#4f46e5}
  h1{font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-.3px;margin:0 0 8px}
  p{font-size:16px;line-height:1.5;color:#444;margin:0 0 16px}
  .card{background:#fff;border:1px solid #e2e6ea;border-radius:14px;padding:4px 16px;margin:0 0 16px;box-shadow:0 1px 4px rgba(0,0,0,.05)}
  .row{display:flex;gap:12px;padding:12px 0;border-top:1px solid #e2e6ea}
  .row:first-child{border-top:none}
  .row dt{width:84px;flex:none;font-size:13px;color:#6b7280;padding-top:2px}
  .row dd{margin:0;font-size:15px;font-weight:600}
  .pill{display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;margin:0 0 14px}
  .pill.wait{background:#fef3c7;color:#92400e} .pill.yes{background:#d1fae5;color:#065f46} .pill.no{background:#fef2f2;color:#991b1b} .pill.gone{background:#e2e6ea;color:#374151}
  .note{background:#eef2ff;border-radius:12px;padding:12px 14px;margin:0 0 18px}
  .note b{display:block;font-size:12px;color:#3730a3;margin:0 0 4px}
  .note span{font-size:15px;line-height:1.5;white-space:pre-line}
  form{margin:0}
  textarea{width:100%;min-height:90px;padding:12px;border:1px solid #e2e6ea;border-radius:10px;font:inherit;font-size:16px;margin:0 0 12px;background:#fff;color:inherit}
  textarea:focus{outline:none;border-color:#4f46e5}
  label{display:block;font-size:14px;color:#6b7280;margin:0 0 6px}
  button{width:100%;padding:15px;border-radius:12px;border:none;font:inherit;font-size:16px;font-weight:700;cursor:pointer;margin:0 0 10px;-webkit-tap-highlight-color:transparent}
  .yes{background:#4f46e5;color:#fff} .yes:active{background:#4338ca}
  .no{background:#fff;color:#b91c1c;border:1px solid #e2e6ea}
  .switch{display:block;text-align:center;font-size:15px;font-weight:600;color:#4f46e5;text-decoration:none;padding:8px}
  .foot{margin:22px 0 0;text-align:center;font-size:13px;color:#9ca3af}
  .done{width:52px;height:52px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:26px;margin:0 0 14px}
  .done.yes{background:#d1fae5;color:#059669} .done.no{background:#e2e6ea;color:#374151}
</style></head><body><main>
<div class="brand"><img src="/icon-192.png" alt="">${esc(MINISTRY.shortName)}</div>
${body}
<p class="foot">You can also answer in Planning Center.</p>
</main></body></html>`
}

const PILL = { U: ['wait', 'Waiting for your answer'], C: ['yes', 'Confirmed'], D: ['no', 'Declined'], gone: ['gone', 'No longer scheduled'] }
const pill = key => PILL[key] ? `<span class="pill ${PILL[key][0]}">${PILL[key][1]}</span>` : ''

function askCard(p) {
  return `<dl class="card">${details(p).map(([k, v]) => `<div class="row"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`
}

function noteBox(p) {
  const note = String(p.note || '').trim()
  return note ? `<div class="note"><b>${p.by ? `Note from ${esc(p.by)}` : 'Note'}</b><span>${esc(note)}</span></div>` : ''
}

function form(token, answer, p) {
  const t = esc(token)
  if (answer === 'decline') {
    return `<form method="post" action="/serve?t=${t}&a=decline">
  <label for="reason">Want to say why? (optional)</label>
  <textarea id="reason" name="reason" maxlength="${MAX_REASON}" placeholder="${p.by ? `${esc(p.by)} will see this` : 'Your leader will see this'}"></textarea>
  <button class="no" type="submit">Decline</button></form>
<a class="switch" href="/serve?t=${t}&a=accept">I can serve after all</a>`
  }
  return `<form method="post" action="/serve?t=${t}&a=accept"><button class="yes" type="submit">Accept, I'll be there</button></form>
<a class="switch" href="/serve?t=${t}&a=decline">I can't make it</a>`
}

// The request as it stands now: the link's details, with the service's name,
// times and the leader's note read fresh from Planning Center when it answers.
async function current(p, d) {
  const [state, plan] = await Promise.all([d.askState(p.plan, p.member).catch(() => null), planFor(p.plan, d)])
  return {
    state,
    p: {
      ...p,
      title: plan.title || p.title || '',
      startsAt: plan.startsAt || p.startsAt || '',
      endsAt: plan.endsAt || p.endsAt || '',
      byName: p.byName || p.by || '',
      note: state?.note || '',
    },
  }
}

// GET shows the request and the button; POST answers it.
export async function answerPage(req, res, deps = {}) {
  const d = { ...realDeps, ...deps }
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Robots-Tag', 'noindex')
  const q = req.query || {}
  const token = String(q.t || '')
  const answer = q.a === 'decline' ? 'decline' : 'accept'
  let p
  try { p = await readServeToken(token, d) } catch {
    return res.status(400).send(page('Link expired', `<h1>This link has expired</h1><p>Answer the request in Planning Center, or ask the leader who scheduled you to send it again.</p>`))
  }
  const first = firstOf(p.name)

  if (req.method === 'POST') {
    const body = typeof req.body === 'string' ? Object.fromEntries(new URLSearchParams(req.body)) : (req.body || {})
    try {
      await d.answerAsk(p.plan, p.member, p.person, answer, String(body.reason || '').slice(0, MAX_REASON))
      d.answered?.(p.plan)
      const { p: now } = await current(p, d)
      return res.send(page('Thanks', answer === 'accept'
        ? `<div class="done yes">✓</div><h1>You're in${first ? `, ${esc(first)}` : ''}!</h1><p>Thanks for serving. Planning Center has you down as confirmed.</p>${askCard(now)}`
        : `<div class="done no">✓</div><h1>Got it${first ? `, ${esc(first)}` : ''}</h1><p>You declined this one. Thanks for letting us know.</p>${askCard(now)}`))
    } catch (err) {
      if (err.message === 'changed') return stateReply(res, p, d)
      console.error('serve answer page error:', err.message)
      return res.status(502).send(page('Try again', `<h1>That didn't go through</h1><p>Planning Center didn't take the answer just now. Try again in a moment, or answer in Planning Center.</p>`))
    }
  }

  const { state, p: now } = await current(p, d)
  if (state && (state.gone || state.status !== 'U')) return stateReply(res, now, d, state)
  const w = whenOf(now.startsAt, now.endsAt)
  const by = now.byName ? `${esc(now.byName)} asked you to serve.` : "You've been asked to serve."
  return res.send(page('Can you serve?', `<p class="eyebrow">Request to serve</p>
<h1>Can you serve${first ? `, ${esc(first)}` : ''}?</h1><p>${by}</p>${pill('U')}${askCard(now)}${noteBox(now)}${form(token, answer, now)}`))
}

async function stateReply(res, p, d, known) {
  let state = known
  if (!known) ({ state, p } = await current(p, d))
  if (state?.gone) return res.send(page('Not scheduled', `<h1>You're not on this one anymore</h1>${pill('gone')}<p>This request was taken back in Planning Center.</p>${askCard(p)}`))
  const word = WORD[state?.status]
  return res.send(page('Already answered', `<h1>${word ? `You already ${word}` : 'This request has changed'}</h1>${pill(state?.status)}<p>To change your answer, use Planning Center.</p>${askCard(p)}`))
}

// ── Wiring ────────────────────────────────────────────────────────
function sendViaResend({ to, subject, text, html }) {
  return fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.RESEND_FROM || 'YA Toolkit <onboarding@resend.dev>', to, subject, text, html }),
  })
}

const realDeps = {
  mailReady: () => !!process.env.RESEND_API_KEY,
  send: sendViaResend,
  pcoFetch,
  answerAsk,
  askState,
  planBasics,
  now: () => Date.now(),
  sign: (payload, exp) => new SignJWT(payload).setProtectedHeader({ alg: 'HS256' }).setExpirationTime(exp).sign(secret()),
  verify: async token => (await jwtVerify(token, secret())).payload,
}
