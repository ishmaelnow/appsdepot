import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL = 'https://test-project.supabase.co'
process.env.SUPABASE_ANON_KEY = 'test-only-anon-key'
process.env.SUPABASE_SECRET_KEY = 'test-only-secret-key'

const { handler } = await import('../netlify/functions/staff-wish-status.ts')
const originalFetch = globalThis.fetch
const wishId = '2e7348c0-e31f-4d62-9ba0-a4e15d11650a'

function request({ method = 'PATCH', authorization, body } = {}) {
  return {
    httpMethod: method,
    headers: authorization ? { authorization } : {},
    queryStringParameters: {},
    body: body === undefined ? JSON.stringify({ wishId, status: 'reviewing' }) : body,
  }
}

function mockAdmin(updateResponse = Response.json({ id: wishId, status: 'reviewing', updated_at: '2026-12-26T18:00:00Z' })) {
  const calls = []
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    const headers = new Headers(init.headers)
    calls.push({ url, init, headers })
    if (url.includes('/auth/v1/user')) {
      assert.equal(headers.get('apikey'), 'test-only-anon-key')
      return Response.json({ id: 'staff-user' })
    }
    if (url.includes('/rest/v1/profiles')) {
      assert.equal(headers.get('apikey'), 'test-only-secret-key')
      return Response.json({ role: 'admin' })
    }
    if (url.includes('/rest/v1/app_wishes')) {
      assert.equal(headers.get('apikey'), 'test-only-secret-key')
      return updateResponse
    }
    throw new Error(`Unexpected request: ${url}`)
  }
  return calls
}

test('requires a signed-in admin before processing a wish update', async () => {
  let called = false
  globalThis.fetch = async () => {
    called = true
    throw new Error('Supabase should not be called')
  }

  const response = await handler(request())
  assert.equal(response.statusCode, 401)
  assert.equal(called, false)
})

test('denies customers without updating a wish', async () => {
  globalThis.fetch = async input => {
    const url = String(input)
    if (url.includes('/auth/v1/user')) return Response.json({ id: 'customer-user' })
    if (url.includes('/rest/v1/profiles')) return Response.json({ role: 'customer' })
    throw new Error(`Wish update must not be queried: ${url}`)
  }

  const response = await handler(request({ authorization: 'Bearer customer-token' }))
  assert.equal(response.statusCode, 403)
})

test('admin can update only the wish status and receives the saved status', async () => {
  const calls = mockAdmin()
  const response = await handler(request({ authorization: 'Bearer admin-token' }))

  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['Cache-Control'], 'no-store')
  assert.deepEqual(JSON.parse(response.body), {
    wish: { id: wishId, status: 'reviewing', updated_at: '2026-12-26T18:00:00Z' },
  })
  const updateCall = calls.find(call => call.url.includes('/rest/v1/app_wishes'))
  assert.ok(updateCall)
  assert.equal(updateCall.init.method, 'PATCH')
  assert.deepEqual(JSON.parse(updateCall.init.body), { status: 'reviewing' })
  assert.match(updateCall.url, new RegExp(`id=eq\\.${wishId}`))
})

test('rejects invalid methods, malformed bodies, IDs, and enum statuses', async () => {
  assert.equal((await handler(request({ method: 'POST' }))).statusCode, 405)
  const admin = 'Bearer admin-token'
  assert.equal((await handler(request({ authorization: admin, body: '{' }))).statusCode, 400)
  assert.equal((await handler(request({ authorization: admin, body: JSON.stringify({ wishId: 'bad', status: 'reviewing' }) }))).statusCode, 400)
  assert.equal((await handler(request({ authorization: admin, body: JSON.stringify({ wishId, status: 'published' }) }))).statusCode, 400)
})

test.after(() => { globalThis.fetch = originalFetch })
