import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL = 'https://test-project.supabase.co'
process.env.SUPABASE_ANON_KEY = 'test-only-anon-key'
process.env.SUPABASE_SECRET_KEY = 'test-only-secret-key'

const { handler } = await import('../netlify/functions/client-wish-sample-renew.ts')
const originalFetch = globalThis.fetch
const sampleId = 'a3f46f99-490c-4e0f-9027-912f61f38736'

function request({ authorization = 'Bearer customer-token', body } = {}) {
  return { httpMethod: 'POST', headers: authorization ? { authorization } : {}, queryStringParameters: {}, body: body ?? JSON.stringify({ sampleId }) }
}

test('customer renewal is authenticated, owner-bound, and extends the configured preview period', async () => {
  const calls = []
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    const headers = new Headers(init.headers)
    calls.push({ url, init, headers })
    if (url.includes('/auth/v1/user')) return Response.json({ id: 'customer-user' })
    if (url.includes('/rest/v1/rpc/renew_wish_sample')) return Response.json({ id: sampleId, expires_at: '2027-01-09T18:00:00.000Z' })
    throw new Error(`Unexpected request: ${url}`)
  }
  const before = Date.now()
  const response = await handler(request())
  assert.equal(response.statusCode, 200)
  const rpc = calls.find(call => call.url.includes('/rpc/renew_wish_sample'))
  assert.ok(rpc)
  const body = JSON.parse(rpc.init.body)
  assert.equal(body.p_sample_id, sampleId)
  assert.equal(body.p_actor_user_id, 'customer-user')
  assert.ok(Date.parse(body.p_expires_at) - before > 13 * 24 * 60 * 60 * 1000)
  assert.ok(Date.parse(body.p_expires_at) - before <= 14 * 24 * 60 * 60 * 1000 + 1000)
})

test('renewal rejects anonymous and malformed requests', async () => {
  let called = false
  globalThis.fetch = async () => { called = true; throw new Error('not expected') }
  assert.equal((await handler(request({ authorization: '' }))).statusCode, 401)
  assert.equal(called, false)
  globalThis.fetch = async input => {
    if (String(input).includes('/auth/v1/user')) return Response.json({ id: 'customer-user' })
    throw new Error('Malformed sample id must not invoke RPC')
  }
  assert.equal((await handler(request({ body: JSON.stringify({ sampleId: 'bad' }) }))).statusCode, 400)
})

test.after(() => { globalThis.fetch = originalFetch })
