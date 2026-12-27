import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL = 'https://test-project.supabase.co'
process.env.SUPABASE_SECRET_KEY = 'test-only-secret-key'
process.env.SUPABASE_ANON_KEY = 'test-only-anon-key'

const { requireStaffUser, StaffAuthorizationError } = await import('../netlify/functions/_staff-auth.ts')

const originalFetch = globalThis.fetch

function mockSupabase({ role = 'customer', profileStatus = 200, authStatus = 200 } = {}) {
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    if (url.includes('/auth/v1/user')) {
      if (authStatus !== 200) return Response.json({ message: 'invalid token' }, { status: authStatus })
      return Response.json({ id: 'user-123', email: 'client@example.test' })
    }
    if (url.includes('/rest/v1/profiles')) {
      assert.equal(new Headers(init.headers).get('apikey'), 'test-only-secret-key')
      if (profileStatus !== 200) return Response.json({ message: 'database unavailable' }, { status: profileStatus })
      return Response.json(role ? { role } : null)
    }
    throw new Error(`Unexpected request: ${url}`)
  }
}

test('rejects missing authorization before querying Supabase', async () => {
  await assert.rejects(
    () => requireStaffUser(),
    error => error instanceof StaffAuthorizationError && error.statusCode === 401,
  )
})

test('denies an authenticated customer based on the server-side profile role', async () => {
  mockSupabase({ role: 'customer' })
  await assert.rejects(
    () => requireStaffUser('Bearer user-token'),
    error => error instanceof StaffAuthorizationError && error.statusCode === 403,
  )
})

test('accepts an admin profile and returns the verified user id', async () => {
  mockSupabase({ role: 'admin' })
  assert.equal(await requireStaffUser('Bearer user-token'), 'user-123')
})

test('fails closed when the staff profile lookup fails', async () => {
  mockSupabase({ profileStatus: 500 })
  await assert.rejects(
    () => requireStaffUser('Bearer user-token'),
    error => error instanceof StaffAuthorizationError && error.statusCode === 503,
  )
})

test('rejects invalid Supabase access tokens', async () => {
  mockSupabase({ authStatus: 401 })
  await assert.rejects(
    () => requireStaffUser('Bearer invalid-token'),
    error => error instanceof StaffAuthorizationError && error.statusCode === 401,
  )
})

test.after(() => { globalThis.fetch = originalFetch })
