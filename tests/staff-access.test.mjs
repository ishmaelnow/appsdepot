import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL = 'https://test-project.supabase.co'
process.env.SUPABASE_ANON_KEY = 'test-only-anon-key'
process.env.SUPABASE_SECRET_KEY = 'test-only-secret-key'

const { handler } = await import('../netlify/functions/staff-access.ts')
const originalFetch = globalThis.fetch

test('staff navigation check is server-authorized and does not expose staff status to guests', async () => {
  globalThis.fetch = async () => { throw new Error('Guest should not call Supabase') }
  assert.equal((await handler({ httpMethod: 'GET', headers: {}, queryStringParameters: {}, body: null })).statusCode, 401)
  globalThis.fetch = async input => {
    const url = String(input)
    if (url.includes('/auth/v1/user')) return Response.json({ id: 'customer-user' })
    if (url.includes('/rest/v1/profiles')) return Response.json({ role: 'customer' })
    throw new Error(`Unexpected request: ${url}`)
  }
  assert.equal((await handler({ httpMethod: 'GET', headers: { authorization: 'Bearer customer-token' }, queryStringParameters: {}, body: null })).statusCode, 403)
  globalThis.fetch = async input => {
    const url = String(input)
    if (url.includes('/auth/v1/user')) return Response.json({ id: 'admin-user' })
    if (url.includes('/rest/v1/profiles')) return Response.json({ role: 'admin' })
    throw new Error(`Unexpected request: ${url}`)
  }
  const response = await handler({ httpMethod: 'GET', headers: { authorization: 'Bearer admin-token' }, queryStringParameters: {}, body: null })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(JSON.parse(response.body), { authorized: true })
})

test.after(() => { globalThis.fetch = originalFetch })
