// Connection card answers → profile (api/_lib/cardAnswers.js).
// Run: npm install, then npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cardBirthdate, cardGender, answersFrom, profileGaps, pickAnswers } from '../api/_lib/cardAnswers.js'

const FIELDS = { gender: '7614027', birthdate: '11016246' }
const NOW = Date.parse('2026-12-07T16:00:00Z')

// Shaped like Aiko's Dec 7 submission: held as unverified, answers on the card only.
function page({ personId = '160906164', at = '2026-12-07T09:30:43Z', gender = 'Female', birthdate = 'Aug 9, 2005' } = {}) {
  return {
    data: [{
      type: 'FormSubmission', id: '48442124',
      attributes: { created_at: at, requires_verification: true, verified: false },
      relationships: {
        person: { data: { type: 'Person', id: personId } },
        form_submission_values: { data: [{ type: 'FormSubmissionValue', id: '1' }, { type: 'FormSubmissionValue', id: '2' }, { type: 'FormSubmissionValue', id: '3' }] },
      },
    }],
    included: [
      { type: 'FormSubmissionValue', id: '1', attributes: { display_value: 'Mobile: (360) 555-0100' }, relationships: { form_field: { data: { id: '7614026' } } } },
      { type: 'FormSubmissionValue', id: '2', attributes: { display_value: gender }, relationships: { form_field: { data: { id: FIELDS.gender } } } },
      { type: 'FormSubmissionValue', id: '3', attributes: { display_value: birthdate }, relationships: { form_field: { data: { id: FIELDS.birthdate } } } },
    ],
  }
}

test('birthdays in the forms Planning Center shows them', () => {
  assert.equal(cardBirthdate('Aug 9, 2005'), '2005-08-09')
  assert.equal(cardBirthdate('August 9, 2005'), '2005-08-09')
  assert.equal(cardBirthdate('2005-08-09'), '2005-08-09')
  assert.equal(cardBirthdate('08/09/2005'), '2005-08-09')
  assert.equal(cardBirthdate('Feb 30, 2005'), null)
  assert.equal(cardBirthdate('Aug 9, 2099'), null)
  assert.equal(cardBirthdate(''), null)
})

test('gender answers', () => {
  assert.equal(cardGender('Female'), 'Female')
  assert.equal(cardGender('M'), 'Male')
  assert.equal(cardGender('Prefer not to say'), null)
  assert.equal(cardGender(undefined), null)
})

test('answers come from the card fields', () => {
  const p = page()
  assert.deepEqual(answersFrom(p.data[0], p.included, FIELDS), { gender: 'Female', birthdate: '2005-08-09' })
})

test('only blanks on the profile are filled; nothing is overwritten', () => {
  const answers = { gender: 'Female', birthdate: '2005-08-09' }
  assert.deepEqual(profileGaps({ gender: null, birthdate: null }, answers), answers)
  assert.deepEqual(profileGaps({ gender: 'Male', birthdate: null }, answers), { birthdate: '2005-08-09' })
  assert.deepEqual(profileGaps({ gender: 'Female', birthdate: '2004-01-01' }, answers), {})
  assert.deepEqual(profileGaps({}, { gender: null, birthdate: null }), {})
})

test('picks this guest\'s recent card, ignores others and old ones', () => {
  assert.deepEqual(pickAnswers(page(), '160906164', NOW), { gender: 'Female', birthdate: '2005-08-09' })
  assert.equal(pickAnswers(page({ personId: '999' }), '160906164', NOW), null)
  assert.equal(pickAnswers(page({ at: '2026-11-01T00:00:00Z' }), '160906164', NOW), null)
  assert.equal(pickAnswers({ data: [] }, '160906164', NOW), null)
})
