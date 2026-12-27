import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL = 'https://test-project.supabase.co'
process.env.SUPABASE_ANON_KEY = 'test-only-anon-key'
process.env.SUPABASE_SECRET_KEY = 'test-only-secret-key'

const { createServerSupabase } = await import('../netlify/functions/_supabase.ts')
const originalFetch = globalThis.fetch

test('ordinary server requests use the anon key even when a privileged key is configured', async () => {
  let requestHeaders
  globalThis.fetch = async (_input, init = {}) => {
    requestHeaders = new Headers(init.headers)
    return Response.json([])
  }

  const client = createServerSupabase('Bearer customer-token')
  assert.ok(client)
  await client.from('build_requests').select('id')

  assert.equal(requestHeaders.get('apikey'), 'test-only-anon-key')
  assert.equal(requestHeaders.get('authorization'), 'Bearer customer-token')
})

test.after(() => { globalThis.fetch = originalFetch })
