// Emailing a request to serve and its answer page (api/_lib/serveEmail.js),
// against stubs. No email is sent and nothing reaches Planning Center.
// Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { emailAsk, askEmail, emailFor, answerPage, serveToken, readServeToken } from '../api/_lib/serveEmail.js'

const ASK = { memberId: '900', personId: '7', name: 'Hannah Lleras', team: 'Band', position: 'Vocals', planId: '1', startsAt: '2099-12-18T03:00:00Z', note: 'Bring your in-ears' }

// A fake signer: the "token" is the payload, readable only by the fake verifier.
const tokens = new Map()
let sent, answered, state
function deps(extra = {}) {
  return {
    mailReady: () => true,
    send: async msg => { sent.push(msg); return { ok: true, status: 200 } },
    pcoFetch: async () => ({ data: [
      { attributes: { address: 'old@example.com', primary: false, blocked: false } },
      { attributes: { address: 'hannah@example.com', primary: true, blocked: false } },
    ] }),
    answerAsk: async (...args) => { answered.push(args); return {} },
    askState: async () => state,
    planBasics: async () => ({ id: '1', title: 'Christmas Night', startsAt: '2099-12-18T03:00:00Z', endsAt: '2099-12-18T05:00:00Z' }),
    now: () => Date.parse('2099-12-10T18:00:00Z'),
    sign: async (payload, exp) => { const t = `tok${tokens.size}`; tokens.set(t, { ...payload, exp }); return t },
    verify: async t => { if (!tokens.has(t)) throw new Error('bad'); return tokens.get(t) },
    link: (t, a) => `https://toolkit.test/serve?t=${t}&a=${a}`,
    ...extra,
  }
}
function fakeRes() {
  const r = { code: 200, headers: {}, body: '' }
  r.status = c => { r.code = c; return r }
  r.setHeader = (k, v) => { r.headers[k] = v }
  r.send = b => { r.body = b; return r }
  return r
}
const p0 = () => tokens.get('tok0')
beforeEach(() => { sent = []; answered = []; state = { status: 'U' }; tokens.clear() })

test('the email goes to their primary address, names the spot, day and note, with Accept and Decline links', async () => {
  const out = await emailAsk(ASK, 'Connor Takata', deps())
  assert.deepEqual(out, { sent: true, to: 'hannah@example.com' })
  assert.equal(sent.length, 1)
  const m = sent[0]
  assert.equal(m.to, 'hannah@example.com')
  assert.match(m.text, /Connor asked you to serve on Band · Vocals/)
  assert.match(m.text, /Bring your in-ears/)
  assert.match(m.html, /serve\?t=tok0&amp;a=accept/)
  assert.match(m.html, /serve\?t=tok0&amp;a=decline/)
  // The details: service name, full date, time range, place, team, position, who asked.
  assert.match(m.text, /Service: Christmas Night/)
  assert.match(m.text, /Date: Thursday, December 17/)
  assert.match(m.text, /Time: 7:00\s?–\s?9:00\sPM/)
  assert.match(m.text, /Where: Venture Church Mill Creek/)
  assert.match(m.text, /Asked by: Connor Takata/)
  assert.match(m.html, /Note from Connor/)
  assert.equal(p0().title, 'Christmas Night')
  const p = tokens.get('tok0')
  assert.equal(p.typ, 'serve'); assert.equal(p.member, '900'); assert.equal(p.person, '7'); assert.equal(p.by, 'Connor')
  assert.equal(p.exp, Math.floor((Date.parse(ASK.startsAt) + 86_400_000) / 1000))   // a day after the service
})

test('no email when Resend is off or they have no usable address', async () => {
  assert.deepEqual(await emailAsk(ASK, '', deps({ mailReady: () => false })), { skipped: 'mail-off' })
  const blocked = deps({ pcoFetch: async () => ({ data: [{ attributes: { address: 'x@example.com', primary: true, blocked: true } }] }) })
  assert.deepEqual(await emailAsk(ASK, '', blocked), { skipped: 'no-email' })
  assert.equal(sent.length, 0)
  assert.equal(await emailFor('7', deps({ pcoFetch: async () => ({ data: [] }) })), '')
})

test('a refused send is an error the caller logs', async () => {
  await assert.rejects(emailAsk(ASK, '', deps({ send: async () => ({ ok: false, status: 403 }) })), /email 403/)
})

test('the email escapes names and notes', () => {
  const m = askEmail({ ...ASK, name: '<b>Hannah</b>', note: '<script>x</script>' }, '', { accept: 'a', decline: 'd' })
  assert.ok(!m.html.includes('<script>'))
  assert.ok(!m.html.includes('<b>Hannah'))
})

test('opening the link only shows the request; it never answers', async () => {
  const d = deps()
  const t = await serveToken(ASK, d)
  const res = fakeRes()
  await answerPage({ method: 'GET', query: { serve: '1', t, a: 'accept' } }, res, d)
  assert.equal(res.code, 200)
  assert.match(res.body, /Can you serve, Hannah\?/)
  assert.match(res.body, /Waiting for your answer/)
  assert.match(res.body, /Christmas Night/)
  assert.match(res.body, /Venture Church Mill Creek/)
  assert.match(res.body, /method="post"/)
  assert.equal(answered.length, 0)
  assert.equal(res.headers['Cache-Control'], 'private, no-store')
})

test('tapping Accept or Decline answers that one request as that person', async () => {
  const d = deps()
  const t = await serveToken(ASK, d)
  let res = fakeRes()
  await answerPage({ method: 'POST', query: { t, a: 'accept' }, body: {} }, res, d)
  assert.deepEqual(answered[0], ['1', '900', '7', 'accept', ''])
  assert.match(res.body, /You're in, Hannah/)
  res = fakeRes()
  await answerPage({ method: 'POST', query: { t, a: 'decline' }, body: 'reason=Out+of+town' }, res, d)
  assert.deepEqual(answered[1], ['1', '900', '7', 'decline', 'Out of town'])
  assert.match(res.body, /You declined this one/)
})

test('an answered, removed or bad request says so instead of showing buttons', async () => {
  const d = deps()
  const t = await serveToken(ASK, d)
  state = { status: 'C' }
  let res = fakeRes()
  await answerPage({ method: 'GET', query: { t } }, res, d)
  assert.match(res.body, /You already accepted/)
  assert.ok(!res.body.includes('method="post"'))
  state = { gone: true }
  res = fakeRes()
  await answerPage({ method: 'GET', query: { t } }, res, d)
  assert.match(res.body, /not on this one anymore/)
  res = fakeRes()
  await answerPage({ method: 'POST', query: { t: 'forged', a: 'accept' }, body: {} }, res, d)
  assert.equal(res.code, 400)
  assert.equal(answered.length, 0)
  await assert.rejects(readServeToken('', d), /bad link/)
})

test('if they answered elsewhere first, the post reports where it stands', async () => {
  const d = deps({ answerAsk: async () => { throw new Error('changed') } })
  const t = await serveToken(ASK, d)
  state = { status: 'D' }
  const res = fakeRes()
  await answerPage({ method: 'POST', query: { t, a: 'accept' }, body: {} }, res, d)
  assert.match(res.body, /You already declined/)
})
