import type { Handler } from '@netlify/functions'
import { createServiceRoleSupabase, getRequestUserId } from './_supabase.ts'
import { InvalidSampleArtifactError, previewContentSecurityPolicy, validateSampleArtifact } from './_sample-artifact.ts'

export const handler: Handler = async event => {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
  if (event.httpMethod !== 'GET') return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) }
  let userId: string | null
  try { userId = await getRequestUserId(event.headers.authorization ?? event.headers.Authorization) }
  catch { return { statusCode: 401, headers, body: 'Authentication required' } }
  if (!userId) return { statusCode: 401, headers, body: 'Authentication required' }
  const sampleId = event.queryStringParameters?.versionId ?? ''
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sampleId)) {
    return { statusCode: 404, headers, body: 'Sample not found' }
  }

  const supabase = createServiceRoleSupabase()
  if (!supabase) return { statusCode: 503, headers, body: 'Private sample access is not configured' }
  const { data: sample, error } = await supabase
    .from('wish_sample_versions')
    .select('artifact_html, artifact_sha256, status, expires_at, app_wishes!inner(customer_user_id)')
    .eq('id', sampleId)
    .eq('app_wishes.customer_user_id', userId)
    .maybeSingle()
  if (error) {
    console.error('Private sample lookup failed:', error.message)
    return { statusCode: 503, headers, body: 'Private sample access is unavailable' }
  }
  if (!sample || sample.status !== 'published' || !sample.expires_at || Date.parse(sample.expires_at) <= Date.now()) {
    return { statusCode: 404, headers, body: 'Sample is unavailable or has expired' }
  }
  try {
    const artifact = validateSampleArtifact(sample.artifact_html)
    if (artifact.sha256 !== sample.artifact_sha256) return { statusCode: 503, headers, body: 'Sample integrity check failed' }
    return {
      statusCode: 200,
      headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': previewContentSecurityPolicy() },
      body: artifact.html,
    }
  } catch (error) {
    if (!(error instanceof InvalidSampleArtifactError)) console.error('Private sample validation failed:', error)
    return { statusCode: 503, headers, body: 'Sample integrity check failed' }
  }
}
