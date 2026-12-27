import type { Handler } from '@netlify/functions'
import { requireStaffUser, StaffAuthorizationError } from './_staff-auth.ts'
import { createServiceRoleSupabase } from './_supabase.ts'
import { InvalidSampleArtifactError, previewContentSecurityPolicy, validateSampleArtifact } from './_sample-artifact.ts'

export const handler: Handler = async event => {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
  if (event.httpMethod !== 'GET') return { statusCode: 405, headers, body: 'Method not allowed' }
  try { await requireStaffUser(event.headers.authorization ?? event.headers.Authorization) }
  catch (error) {
    if (error instanceof StaffAuthorizationError) return { statusCode: error.statusCode, headers, body: error.message }
    return { statusCode: 503, headers, body: 'Staff authorization is unavailable' }
  }
  const sampleId = event.queryStringParameters?.versionId ?? ''
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sampleId)) return { statusCode: 404, headers, body: 'Sample not found' }
  const supabase = createServiceRoleSupabase()
  if (!supabase) return { statusCode: 503, headers, body: 'Private sample storage is not configured' }
  const { data: sample, error } = await supabase
    .from('wish_sample_versions')
    .select('artifact_html, artifact_sha256, status')
    .eq('id', sampleId)
    .maybeSingle()
  if (error) return { statusCode: 503, headers, body: 'Private sample preview is unavailable' }
  if (!sample || ['revoked', 'superseded'].includes(sample.status)) return { statusCode: 404, headers, body: 'Sample not found' }
  try {
    const artifact = validateSampleArtifact(sample.artifact_html)
    if (artifact.sha256 !== sample.artifact_sha256) return { statusCode: 503, headers, body: 'Sample integrity check failed' }
    return { statusCode: 200, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': previewContentSecurityPolicy() }, body: artifact.html }
  } catch (error) {
    if (!(error instanceof InvalidSampleArtifactError)) console.error('Staff sample validation failed:', error)
    return { statusCode: 503, headers, body: 'Sample integrity check failed' }
  }
}
