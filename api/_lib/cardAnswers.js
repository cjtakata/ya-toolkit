// Connection card answers → the guest's Planning Center profile.
//
// A guest who already has a profile and fills out the Planning Center form
// without signing in gets their submission held as "unverified", and their
// gender and birthday never reach the profile. Routing reads both from the
// profile, so such a guest went to the admins only. Before routing, copy the
// card's answers onto the profile, but only where the profile has none: a
// value already on the profile is never changed.
// (YA Connect cards already fill blanks themselves, before the card is made.)
import { pcoFetch } from './pco.js'
import { MINISTRY } from '../../ministry.config.js'

const CARD = MINISTRY.pco.connectionCard
// Only a card filled out in the last two days counts: an old one can't speak
// for today's guest.
const FRESH_MS = 2 * 86_400_000

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const pad = n => String(n).padStart(2, '0')

// "Aug 9, 2005", "August 9, 2005", "2005-08-09" or "08/09/2005" → "2005-08-09"; else null.
export function cardBirthdate(text) {
  const s = String(text || '').trim()
  let y, m, d
  let r
  if ((r = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) [y, m, d] = [r[1], r[2], r[3]].map(Number)
  else if ((r = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) [m, d, y] = [r[1], r[2], r[3]].map(Number)
  else if ((r = s.match(/^([A-Za-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})$/))) {
    m = MONTHS.indexOf(r[1].slice(0, 3).toLowerCase()) + 1
    d = Number(r[2]); y = Number(r[3])
  } else return null
  if (!m || m > 12 || !d || d > 31 || y < 1900) return null
  const date = new Date(Date.UTC(y, m - 1, d))
  if (date.getUTCMonth() !== m - 1 || date > new Date()) return null   // no Feb 30, no future dates
  return `${y}-${pad(m)}-${pad(d)}`
}

// "Female" / "Male" (or "F" / "M", "Woman", "Guy"…) → "Female" | "Male" | null.
export function cardGender(text) {
  const s = String(text || '').trim().toLowerCase()
  if (/^(f|female|woman|girl)$/.test(s)) return 'Female'
  if (/^(m|male|man|guy)$/.test(s)) return 'Male'
  return null
}

// One submission (with its included values) → { gender, birthdate } from the card.
export function answersFrom(submission, included = [], fields = CARD) {
  const ids = new Set((submission?.relationships?.form_submission_values?.data || []).map(v => String(v.id)))
  const values = included.filter(x => x.type === 'FormSubmissionValue' && ids.has(String(x.id)))
  const valueOf = fieldId => values.find(v => String(v.relationships?.form_field?.data?.id) === String(fieldId))?.attributes?.display_value
  return { gender: cardGender(valueOf(fields.gender)), birthdate: cardBirthdate(valueOf(fields.birthdate)) }
}

// What to write: only the card's answers for attributes the profile is missing.
export function profileGaps(person = {}, answers = {}) {
  const patch = {}
  if (!person.gender && answers.gender) patch.gender = answers.gender
  if (!person.birthdate && answers.birthdate) patch.birthdate = answers.birthdate
  return patch
}

// The guest's newest connection card, if it's recent. → { gender, birthdate } or null
// Reads the form's newest submissions and picks this guest's (the card was
// filled out seconds before its follow-up card, so it is near the top).
export async function latestCardAnswers(personId, now = Date.now()) {
  if (!CARD?.formId) return null
  const res = await pcoFetch(`/people/v2/forms/${CARD.formId}/form_submissions`
    + '?order=-created_at&per_page=25&include=form_submission_values')
  return pickAnswers(res, personId, now)
}

// From a page of submissions: this guest's newest recent one. → answers or null
export function pickAnswers(res, personId, now = Date.now()) {
  const sub = (res?.data || [])
    .filter(x => String(x.relationships?.person?.data?.id) === String(personId))
    .sort((x, y) => Date.parse(y.attributes?.created_at || 0) - Date.parse(x.attributes?.created_at || 0))[0]
  if (!sub || now - Date.parse(sub.attributes?.created_at || 0) > FRESH_MS) return null
  return answersFrom(sub, res.included || [])
}

// Fill the profile's blank gender / birthday from the guest's newest card.
// person: the profile's attributes as just read. → { gender, birthdate, filled: [...] }
export async function fillProfileFromCard(personId, person = {}) {
  const same = { gender: person.gender || null, birthdate: person.birthdate || null, filled: [] }
  if (person.gender && person.birthdate) return same
  const answers = await latestCardAnswers(personId)
  const patch = profileGaps(person, answers || {})
  if (!Object.keys(patch).length) return same
  await pcoFetch(`/people/v2/people/${personId}`, {
    method: 'PATCH',
    body: JSON.stringify({ data: { type: 'Person', id: String(personId), attributes: patch } }),
  })
  return { gender: patch.gender || same.gender, birthdate: patch.birthdate || same.birthdate, filled: Object.keys(patch) }
}
