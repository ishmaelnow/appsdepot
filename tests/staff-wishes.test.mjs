import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL = 'https://test-project.supabase.co'
process.env.SUPABASE_ANON_KEY = 'test-only-anon-key'
process.env.SUPABASE_SECRET_KEY = 'test-only-secret-key'

const { handler } = await import('../netlify/functions/staff-wishes.ts')
const originalFetch = globalThis.fetch

function request({ method = 'GET', authorization, query = {} } = {}) {
  return {
    httpMethod: method,
    headers: authorization ? { authorization } : {},
    queryStringParameters: query,
    body: null,
  }
}

function mockAdminAndWishes(wishes) {
  const calls = []
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    const headers = new Headers(init.headers)
    calls.push({ url, headers })
    if (url.includes('/auth/v1/user')) {
      assert.equal(headers.get('apikey'), 'test-only-anon-key')
      return Response.json({ id: 'staff-user', email: 'staff@example.test' })
    }
    if (url.includes('/rest/v1/profiles')) {
      assert.equal(headers.get('apikey'), 'test-only-secret-key')
      return Response.json({ role: 'admin' })
    }
    if (url.includes('/rest/v1/app_wishes')) {
      assert.equal(headers.get('apikey'), 'test-only-secret-key')
      return Response.json(wishes)
    }
    throw new Error(`Unexpected request: ${url}`)
  }
  return calls
}

test('staff wish queue rejects requests without a bearer token', async () => {
  let called = false
  globalThis.fetch = async () => {
    called = true
    throw new Error('Supabase should not be called')
  }

  const response = await handler(request())
  assert.equal(response.statusCode, 401)
  assert.equal(called, false)
  assert.equal(response.headers['Cache-Control'], 'no-store')
})

test('staff wish queue denies a signed-in customer before listing wishes', async () => {
  globalThis.fetch = async input => {
    const url = String(input)
    if (url.includes('/auth/v1/user')) return Response.json({ id: 'customer-user' })
    if (url.includes('/rest/v1/profiles')) return Response.json({ role: 'customer' })
    throw new Error(`Wish data must not be queried: ${url}`)
  }

  const response = await handler(request({ authorization: 'Bearer customer-token' }))
  assert.equal(response.statusCode, 403)
})

test('admin can list a bounded page of wishes without internal notes', async () => {
  const firstWish = { id: 'wish-1', wish_number: 'WISH-001', title: 'Booking app', status: 'new' }
  const secondWish = { id: 'wish-2', wish_number: 'WISH-002', title: 'Inventory app', status: 'new' }
  const calls = mockAdminAndWishes([firstWish, secondWish, { id: 'wish-3', wish_number: 'WISH-003' }])
  const response = await handler(request({
    authorization: 'Bearer admin-token',
    query: { limit: '2', offset: '3' },
  }))

  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['Cache-Control'], 'no-store')
  assert.deepEqual(JSON.parse(response.body), {
    wishes: [{ ...firstWish, sample_versions: [] }, { ...secondWish, sample_versions: [] }],
    pagination: { limit: 2, offset: 3, hasMore: true },
  })
  const wishesCall = calls.find(call => call.url.includes('/rest/v1/app_wishes'))
  assert.ok(wishesCall)
  const url = new URL(wishesCall.url)
  assert.equal(url.searchParams.get('limit'), '3')
  assert.equal(url.searchParams.get('offset'), '3')
  assert.equal(url.searchParams.get('select'), 'id,wish_number,customer_user_id,title,category_name,description,target_users,features,inspiration,budget_range,timeline,name,email,company,status,created_at,updated_at')
  assert.equal(url.searchParams.has('internal_notes'), false)
})

test('staff wish queue rejects other methods and caps pagination values', async () => {
  const methodResponse = await handler(request({ method: 'POST' }))
  assert.equal(methodResponse.statusCode, 405)

  mockAdminAndWishes([])
  const pageResponse = await handler(request({
    authorization: 'Bearer admin-token',
    query: { limit: '9999', offset: '999999999999999999999' },
  }))
  assert.equal(pageResponse.statusCode, 200)
  assert.deepEqual(JSON.parse(pageResponse.body).pagination, {
    limit: 100,
    offset: 1_000_000,
    hasMore: false,
  })
})

test.after(() => { globalThis.fetch = originalFetch })
