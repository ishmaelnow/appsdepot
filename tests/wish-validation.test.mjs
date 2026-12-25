import test from 'node:test'
import assert from 'node:assert/strict'
import { isValidWishBody } from '../netlify/functions/_wish-validation.ts'

const valid = { title: 'QA wish', description: 'Appointments', name: 'Tester', email: 'qa@example.com', features: [] }

test('rejects payloads that previously crashed before validation', () => {
  for (const body of [null, [], {}, { ...valid, features: undefined }, { ...valid, features: {} }, { ...valid, features: [null] }, { ...valid, title: 5 }, { ...valid, company: {} }]) {
    assert.equal(isValidWishBody(body), false)
  }
})

test('accepts form payloads with optional fields and blank feature rows', () => {
  assert.equal(isValidWishBody(valid), true)
  assert.equal(isValidWishBody({ ...valid, features: ['', 'Reminders'], company: '', timeline: 'ASAP' }), true)
})

test('rejects empty required fields and invalid email', () => {
  for (const field of ['title', 'description', 'name', 'email']) {
    assert.equal(isValidWishBody({ ...valid, [field]: ' ' }), false)
  }
  assert.equal(isValidWishBody({ ...valid, email: 'invalid' }), false)
})
