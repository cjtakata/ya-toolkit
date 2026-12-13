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
import { answerAsk, askState } from './services.js'
import { dayOf } from './serveAsks.js'
import { MINISTRY } from '../../ministry.config.js'

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const spotOf = a => [a.team, a.position].filter(Boolean).join(' · ') || 'a team'
const firstOf = name => String(name || '').trim().split(/\s+/)[0] || ''
const appUrl = () => (process.env.APP_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')).trim().replace(/\/+$/, '')
const DAY_MS = 24 * 60 * 60_000
const MAX_REASON = 500

// ── The link ──────────────────────────────────────────────────────
// Good until a day after the service (or 60 days when the date is unknown).
export async function serveToken(ask, d = realDeps) {
  const start = Date.parse(ask.startsAt || '')
  const exp = Math.floor(((Number.isFinite(start) ? start + DAY_MS : d.now() + 60 * DAY_MS)) / 1000)
  return d.sign({
    typ: 'serve', plan: String(ask.planId), member: String(ask.memberId), person: String(ask.personId),
    name: ask.name || '', team: ask.team || '', position: ask.position || '', startsAt: ask.startsAt || '',
    by: firstOf(ask.askedBy),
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
// ask: { memberId, personId, name, team, position, planId, startsAt, note }
export function askEmail(ask, askerName, links) {
  const first = firstOf(ask.name) || 'there'
  const who = firstOf(askerName)
  const spot = spotOf(ask)
  const day = dayOf(ask.startsAt)
  const asked = `${who ? `${who} asked you` : "You've been asked"} to serve on ${spot}, ${day}.`
  const note = String(ask.note || '').trim()
  const btn = (href, label, bg, fg) =>
    `<a href="${esc(href)}" style="display:inline-block;padding:12px 22px;margin:0 8px 8px 0;border-radius:10px;background:${bg};color:${fg};font-weight:700;font-size:15px;text-decoration:none;">${label}</a>`
  return {
    subject: `Can you serve ${day}?`,
    text:
      `Hey ${first},\n\n${asked}\n\n` +
      (note ? `Note: ${note}\n\n` : '') +
      `Accept: ${links.accept}\nDecline: ${links.decline}\n\n` +
      `You can also answer in Planning Center.\n\n${MINISTRY.shortName}`,
    html: `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;">
        <h1 style="font-size:22px;font-weight:800;color:#1a1d23;margin:0 0 8px;">Hey ${esc(first)}</h1>
        <p style="font-size:15px;color:#444;line-height:1.6;margin:0 0 16px;">${esc(asked)}</p>
        ${note ? `<p style="font-size:14px;color:#444;line-height:1.5;margin:0 0 20px;padding:12px 14px;background:#f4f4f7;border-radius:10px;white-space:pre-line;">${esc(note)}</p>` : ''}
        <div style="margin:0 0 16px;">${btn(links.accept, 'Accept', '#4f46e5', '#ffffff')}${btn(links.decline, 'Decline', '#f4f4f7', '#1a1d23')}</div>
        <p style="font-size:12px;color:#9ca3af;line-height:1.6;margin:16px 0 0;">You can also answer in Planning Center. ${esc(MINISTRY.shortName)}</p>
      </div>`,
  }
}

// Their primary email in Planning Center People (or the first that isn't blocked).
export async function emailFor(personId, d = realDeps) {
  const { data = [] } = await d.pcoFetch(`/people/v2/people/${personId}/emails`)
  const ok = data.map(e => e.attributes || {}).filter(a => a.address && !a.blocked)
  return (ok.find(a => a.primary) || ok[0])?.address || ''
}

// → { sent: true, to } | { skipped: 'mail-off' | 'no-email' | 'no-link' }
export async function emailAsk(ask, askerName = '', deps = {}) {
  const d = { ...realDeps, ...deps }
  if (!d.mailReady()) return { skipped: 'mail-off' }
  if (!ask?.personId || !ask?.memberId || !ask?.planId) return { skipped: 'no-email' }
  if (!appUrl() && !deps.link) return { skipped: 'no-link' }
  const to = await emailFor(ask.personId, d)
  if (!to) return { skipped: 'no-email' }
  const token = await serveToken({ ...ask, askedBy: askerName }, d)
  const link = deps.link || linkFor
  const msg = askEmail(ask, askerName, { accept: link(token, 'accept'), decline: link(token, 'decline') })
  const r = await d.send({ to, ...msg })
  if (!r.ok) throw new Error(`email ${r.status}`)
  return { sent: true, to }
}

// ── The answer page ───────────────────────────────────────────────
const WORD = { C: 'accepted', D: 'declined' }

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)}</title>
<style>
  body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f6f7f9;color:#1a1d23}
  main{max-width:440px;margin:0 auto;padding:40px 22px}
  h1{font-size:24px;font-weight:800;margin:0 0 8px}
  p{font-size:16px;line-height:1.5;color:#444;margin:0 0 16px}
  .card{background:#fff;border:1px solid #e2e6ea;border-radius:14px;padding:18px;margin:0 0 18px}
  .spot{font-weight:700;color:#1a1d23}
  .note{white-space:pre-line;font-size:15px}
  form{margin:0}
  textarea{width:100%;box-sizing:border-box;min-height:84px;padding:12px;border:1px solid #e2e6ea;border-radius:10px;font:inherit;font-size:15px;margin:0 0 12px}
  label{display:block;font-size:14px;color:#6b7280;margin:0 0 6px}
  button{width:100%;padding:15px;border-radius:12px;border:none;font:inherit;font-size:16px;font-weight:700;cursor:pointer;margin:0 0 10px}
  .yes{background:#4f46e5;color:#fff} .no{background:#fff;color:#b91c1c;border:1px solid #e2e6ea}
  .switch{display:block;text-align:center;font-size:14px;color:#4f46e5;margin-top:6px}
</style></head><body><main>${body}</main></body></html>`
}

function askCard(p) {
  return `<div class="card"><p class="spot">${esc(spotOf(p))}</p><p style="margin:0">${esc(dayOf(p.startsAt))}</p></div>`
}

function form(token, answer, p) {
  const first = firstOf(p.name)
  const t = esc(token)
  if (answer === 'decline') {
    return `<form method="post" action="/serve?t=${t}&a=decline">
  <label for="reason">Want to say why? (optional)</label>
  <textarea id="reason" name="reason" maxlength="${MAX_REASON}"></textarea>
  <button class="no" type="submit">Decline</button></form>
<a class="switch" href="/serve?t=${t}&a=accept">I can serve after all</a>`
  }
  return `<form method="post" action="/serve?t=${t}&a=accept"><button class="yes" type="submit">Accept${first ? `, I'll be there` : ''}</button></form>
<a class="switch" href="/serve?t=${t}&a=decline">I can't make it</a>`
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
      return res.send(page('Thanks', answer === 'accept'
        ? `<h1>You're in${first ? `, ${esc(first)}` : ''}!</h1>${askCard(p)}<p>Thanks for serving. Planning Center has you down as confirmed.</p>`
        : `<h1>Got it</h1>${askCard(p)}<p>You declined this one. Thanks for letting us know.</p>`))
    } catch (err) {
      if (err.message === 'changed') return stateReply(res, p, d)
      console.error('serve answer page error:', err.message)
      return res.status(502).send(page('Try again', `<h1>That didn't go through</h1><p>Planning Center didn't take the answer just now. Try again in a moment, or answer in Planning Center.</p>`))
    }
  }

  const state = await d.askState(p.plan, p.member).catch(() => null)
  if (state && (state.gone || state.status !== 'U')) return stateReply(res, p, d, state)
  const by = p.by ? `${esc(p.by)} asked you to serve.` : "You've been asked to serve."
  return res.send(page('Can you serve?', `<h1>Can you serve?</h1><p>${by}</p>${askCard(p)}${form(token, answer, p)}`))
}

async function stateReply(res, p, d, known) {
  const state = known || await d.askState(p.plan, p.member).catch(() => null)
  if (state?.gone) return res.send(page('Not scheduled', `<h1>You're not on this one anymore</h1>${askCard(p)}<p>This request was taken back in Planning Center.</p>`))
  const word = WORD[state?.status]
  return res.send(page('Already answered', `<h1>${word ? `You already ${word}` : 'This request has changed'}</h1>${askCard(p)}<p>To change your answer, use Planning Center.</p>`))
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
  now: () => Date.now(),
  sign: (payload, exp) => new SignJWT(payload).setProtectedHeader({ alg: 'HS256' }).setExpirationTime(exp).sign(secret()),
  verify: async token => (await jwtVerify(token, secret())).payload,
}
