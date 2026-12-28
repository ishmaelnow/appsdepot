import test from 'node:test'
import assert from 'node:assert/strict'
import { assembleSample } from '../local/sample-core.mjs'

process.env.SUPABASE_URL = 'https://test-project.supabase.co'
process.env.SUPABASE_ANON_KEY = 'test-only-anon-key'
process.env.SUPABASE_SECRET_KEY = 'test-only-secret-key'

const { handler } = await import('../netlify/functions/staff-sample-version.ts')
const originalFetch = globalThis.fetch
const wishId = '2e7348c0-e31f-4d62-9ba0-a4e15d11650a'
const sampleId = 'a3f46f99-490c-4e0f-9027-912f61f38736'
const jobId = '876de317-4c7e-4db4-95e6-2f91b3a2aa11'
const html = assembleSample({ html: '<p>Sample</p>', css: 'p { color: green }', javascript: "document.body.dataset.ready='yes'" }, 'Sample')

function request({ authorization, body } = {}) {
  return {
    httpMethod: 'POST',
    headers: authorization ? { authorization } : {},
    queryStringParameters: {},
    body: body === undefined ? JSON.stringify({
      wishId,
      jobId,
      generationInstructions: 'Build the booking workflow, including service and stylist selection.',
      html,
      provider: 'ollama',
      model: 'qwen3.5:9b',
      durationMs: 45000,
      instructionRevision: 1,
      outcome: 'ready',
      startedAt: '2026-12-26T18:00:00.000Z',
      completedAt: '2026-12-26T18:00:45.000Z',
    }) : body,
  }
}

function mockAdmin({ owner = 'client-user' } = {}) {
  const calls = []
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    const headers = new Headers(init.headers)
    calls.push({ url, init, headers })
    if (url.includes('/auth/v1/user')) return Response.json({ id: 'staff-user' })
    if (url.includes('/rest/v1/profiles')) return Response.json({ role: 'admin' })
    if (url.includes('/rest/v1/app_wishes')) return Response.json({ id: wishId, customer_user_id: owner })
    if (url.includes('/rest/v1/rpc/create_wish_sample_version')) {
      assert.equal(headers.get('apikey'), 'test-only-secret-key')
      return Response.json({ id: sampleId, wish_id: wishId, version_number: 1, status: 'internal_testing', provider: 'ollama' })
    }
    if (url.includes('/rest/v1/rpc/record_wish_sample_generation_usage')) return Response.json({ id: sampleId, recorded: true })
    throw new Error(`Unexpected request: ${url}`)
  }
  return calls
}

test('sample draft upload requires an authenticated staff admin', async () => {
  let called = false
  globalThis.fetch = async () => { called = true; throw new Error('not expected') }
  assert.equal((await handler(request())).statusCode, 401)
  assert.equal(called, false)
  globalThis.fetch = async input => {
    const url = String(input)
    if (url.includes('/auth/v1/user')) return Response.json({ id: 'customer-user' })
    if (url.includes('/rest/v1/profiles')) return Response.json({ role: 'customer' })
    throw new Error(`Sample must not be stored: ${url}`)
  }
  assert.equal((await handler(request({ authorization: 'Bearer customer-token' }))).statusCode, 403)
})

test('admin upload validates the portable artifact, records provenance, and saves only an internal QA version', async () => {
  const calls = mockAdmin()
  const response = await handler(request({ authorization: 'Bearer admin-token' }))
  assert.equal(response.statusCode, 201)
  const result = JSON.parse(response.body)
  assert.equal(result.sample.id, sampleId)
  assert.equal(result.sample.status, 'internal_testing')
  const rpc = calls.find(call => call.url.includes('/rpc/create_wish_sample_version'))
  assert.ok(rpc)
  const body = JSON.parse(rpc.init.body)
  assert.equal(body.p_wish_id, wishId)
  assert.equal(body.p_generation_job_id, jobId)
  assert.equal(body.p_generation_instructions, 'Build the booking workflow, including service and stylist selection.')
  assert.equal(body.p_provider, 'ollama')
  assert.equal(body.p_model, 'qwen3.5:9b')
  assert.equal(body.p_generation_duration_ms, 45000)
  assert.equal(body.p_generation_completed_at, '2026-12-26T18:00:45.000Z')
  assert.match(body.p_artifact_sha256, /^[a-f0-9]{64}$/)
  assert.equal(body.p_actor_user_id, 'staff-user')
})

test('guest wish without a verified customer account cannot receive a private sample draft', async () => {
  mockAdmin({ owner: null })
  const response = await handler(request({ authorization: 'Bearer admin-token' }))
  assert.equal(response.statusCode, 409)
  assert.match(JSON.parse(response.body).error, /verified customer account/)
})

test('invalid artifact and unknown provider are rejected before persistence', async () => {
  const invalidCalls = mockAdmin()
  const invalidArtifact = await handler(request({ authorization: 'Bearer admin-token', body: JSON.stringify({ wishId, html: '<script>bad</script>', provider: 'ollama', model: 'qwen3.5:9b', outcome: 'ready' }) }))
  assert.equal(invalidArtifact.statusCode, 400)
  assert.equal(invalidCalls.some(call => call.url.includes('/rest/v1/rpc/')), false)
  const nonLocalCalls = mockAdmin()
  const unknownProvider = await handler(request({ authorization: 'Bearer admin-token', body: JSON.stringify({ wishId, html, provider: 'unknown', model: 'future-model', outcome: 'ready', startedAt: '2026-12-26T18:00:00Z', completedAt: '2026-12-26T18:00:01Z' }) }))
  assert.equal(unknownProvider.statusCode, 400)
  assert.equal(nonLocalCalls.some(call => call.url.includes('/rest/v1/rpc/')), false)
})

test('staff can save an internally tested sample produced by a selected external provider', async () => {
  const calls = mockAdmin()
  const body = JSON.parse(request().body)
  body.provider = 'mistral'
  body.model = 'mistral-small-2603'
  const unauthorized = await handler(request({ authorization: 'Bearer admin-token', body: JSON.stringify(body) }))
  assert.equal(unauthorized.statusCode, 400)
  assert.equal(calls.some(call => call.url.includes('/rest/v1/rpc/')), false)
  body.externalTransmissionAuthorized = true
  const response = await handler(request({ authorization: 'Bearer admin-token', body: JSON.stringify(body) }))
  assert.equal(response.statusCode, 201)
  const rpc = calls.find(call => call.url.includes('/rpc/create_wish_sample_version'))
  assert.equal(JSON.parse(rpc.init.body).p_provider, 'mistral')
  assert.equal(JSON.parse(rpc.init.body).p_model, 'mistral-small-2603')
})

test('staff draft upload records provider usage and cost through the protected database function', async () => {
  const calls = mockAdmin()
  const body = JSON.parse(request().body)
  body.provider = 'openai'
  body.model = 'gpt-6.2-sol'
  body.externalTransmissionAuthorized = true
  body.usage = { input_tokens: 1000, output_tokens: 500, total_tokens: 1500 }
  body.estimatedCostUsd = 0.007
  const response = await handler(request({ authorization: 'Bearer admin-token', body: JSON.stringify(body) }))
  assert.equal(response.statusCode, 201)
  const usageCall = calls.find(call => call.url.includes('/rpc/record_wish_sample_generation_usage'))
  assert.ok(usageCall)
  assert.equal(JSON.parse(usageCall.init.body).p_sample_id, sampleId)
  assert.deepEqual(JSON.parse(usageCall.init.body).p_usage_metadata, { ...body.usage, external_processing_authorized: true })
  assert.equal(JSON.parse(usageCall.init.body).p_estimated_cost, 0.007)
  assert.equal(JSON.parse(usageCall.init.body).p_external_processing_authorized, true)
})

test('staff can save a manually edited artifact as a new QA draft without external-provider authorization or usage recording', async () => {
  const calls = mockAdmin()
  const body = JSON.parse(request().body)
  body.provider = 'manual'
  body.model = 'staff-html-editor'
  body.externalTransmissionAuthorized = false
  body.durationMs = 0
  const response = await handler(request({ authorization: 'Bearer admin-token', body: JSON.stringify(body) }))
  assert.equal(response.statusCode, 201)
  const rpc = calls.find(call => call.url.includes('/rpc/create_wish_sample_version'))
  assert.ok(rpc)
  const saved = JSON.parse(rpc.init.body)
  assert.equal(saved.p_provider, 'manual')
  assert.equal(saved.p_model, 'staff-html-editor')
  assert.equal(saved.p_generation_duration_ms, 0)
  assert.equal(calls.some(call => call.url.includes('/rpc/record_wish_sample_generation_usage')), false)
})

test.after(() => { globalThis.fetch = originalFetch })
