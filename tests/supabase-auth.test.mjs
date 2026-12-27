import test from 'node:test'
import assert from 'node:assert/strict'
import { getBearerToken, getRequestUserId } from '../netlify/functions/_supabase.ts'

test('does not confuse an absent authorization header with a token', () => {
  assert.equal(getBearerToken(), null)
})

test('accepts a single bearer token case-insensitively', () => {
  assert.equal(getBearerToken('Bearer test-token'), 'test-token')
  assert.equal(getBearerToken('  bearer test-token  '), 'test-token')
})

test('rejects malformed or empty authorization headers instead of treating them as guests', () => {
  for (const header of ['', 'Basic test-token', 'Bearer', 'Bearer token extra']) {
    assert.throws(() => getBearerToken(header))
  }
})

test('rejects malformed authorization before any database client is created', async () => {
  await assert.rejects(() => getRequestUserId('Bearer invalid token'), /Invalid authorization header/)
})
