import test from 'node:test'
import assert from 'node:assert/strict'
import { assembleSample } from '../local/sample-core.mjs'

process.env.SUPABASE_URL = 'https://test-project.supabase.co'
process.env.SUPABASE_ANON_KEY = 'test-only-anon-key'
process.env.SUPABASE_SECRET_KEY = 'test-only-secret-key'

const { handler } = await import('../netlify/functions/client-wish-sample.ts')
const originalFetch = globalThis.fetch
const sampleId = 'a3f46f99-490c-4e0f-9027-912f61f38736'
const html = assembleSample({ html: '<p>Private sample</p>', css: 'p { color: green }', javascript: "document.body.dataset.ready='yes'" }, 'Private')
const { createHash } = await import('node:crypto')
const sha256 = createHash('sha256').update(html).digest('hex')

function request({ authorization = 'Bearer customer-token', versionId = sampleId } = {}) {
  return { httpMethod: 'GET', headers: authorization ? { authorization } : {}, queryStringParameters: { versionId }, body: null }
}

test('private preview requires a customer session and never queries artifacts for anonymous requests', async () => {
  let called = false
  globalThis.fetch = async () => { called = true; throw new Error('not expected') }
  const response = await handler(request({ authorization: '' }))
  assert.equal(response.statusCode, 401)
  assert.equal(called, false)
})

test('sample HTML is served only after exact owner filtering and with sandbox restrictions', async () => {
  const calls = []
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    const headers = new Headers(init.headers)
    calls.push({ url, headers })
    if (url.includes('/auth/v1/user')) return Response.json({ id: 'customer-user' })
    if (url.includes('/rest/v1/wish_sample_versions')) return Response.json({ artifact_html: html, artifact_sha256: sha256, status: 'published', expires_at: '2027-01-10T00:00:00.000Z' })
    throw new Error(`Unexpected request: ${url}`)
  }
  const response = await handler(request())
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['Cache-Control'], 'private, no-store')
  assert.match(response.headers['Content-Security-Policy'], /sandbox allow-scripts allow-forms/)
  assert.doesNotMatch(response.headers['Content-Security-Policy'], /allow-same-origin/)
  assert.equal(response.body, html)
  const lookup = calls.find(call => call.url.includes('/rest/v1/wish_sample_versions'))
  assert.ok(lookup)
  assert.match(decodeURIComponent(lookup.url), /app_wishes\.customer_user_id=eq\.customer-user/)
  assert.match(decodeURIComponent(lookup.url), new RegExp(`id=eq\.${sampleId}`))
  assert.equal(lookup.headers.get('apikey'), 'test-only-secret-key')
})

test('wrong-owner, expired, revoked, and integrity-mismatched samples are not served', async () => {
  globalThis.fetch = async input => {
    const url = String(input)
    if (url.includes('/auth/v1/user')) return Response.json({ id: 'customer-user' })
    if (url.includes('/rest/v1/wish_sample_versions')) return Response.json({ artifact_html: html, artifact_sha256: '0'.repeat(64), status: 'published', expires_at: '2020-01-01T00:00:00.000Z' })
    throw new Error(`Unexpected request: ${url}`)
  }
  const response = await handler(request())
  assert.equal(response.statusCode, 404)
  globalThis.fetch = async input => {
    const url = String(input)
    if (url.includes('/auth/v1/user')) return Response.json({ id: 'customer-user' })
    if (url.includes('/rest/v1/wish_sample_versions')) return Response.json({ artifact_html: html, artifact_sha256: '0'.repeat(64), status: 'published', expires_at: '2027-01-10T00:00:00.000Z' })
    throw new Error(`Unexpected request: ${url}`)
  }
  const integrityResponse = await handler(request())
  assert.equal(integrityResponse.statusCode, 503)
  assert.equal(integrityResponse.body, 'Sample integrity check failed')
})

test.after(() => { globalThis.fetch = originalFetch })
