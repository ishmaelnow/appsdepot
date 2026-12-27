import type { Handler } from '@netlify/functions'
import { requireStaffUser, StaffAuthorizationError } from './_staff-auth.ts'
import { createServiceRoleSupabase } from './_supabase.ts'
import { InvalidSampleArtifactError, previewDurationMs, validateSampleArtifact } from './_sample-artifact.ts'

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
type Action = 'approve' | 'publish' | 'revoke'

export const handler: Handler = async event => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) }
  let staffUserId: string
  try {
    staffUserId = await requireStaffUser(event.headers.authorization ?? event.headers.Authorization)
  } catch (error) {
    if (error instanceof StaffAuthorizationError) return { statusCode: error.statusCode, headers, body: JSON.stringify({ error: error.message }) }
    console.error('Sample action authorization failed:', error)
    return { statusCode: 503, headers, body: JSON.stringify({ error: 'Staff authorization is unavailable' }) }
  }

  let body: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(event.body ?? '')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid')
    body = parsed as Record<string, unknown>
  } catch {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid sample action request' }) }
  }
  const sampleId = typeof body.sampleId === 'string' ? body.sampleId : ''
  const action = body.action as Action
  if (!uuid.test(sampleId) || !['approve', 'publish', 'revoke'].includes(action)) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Valid sample and staff action are required' }) }
  }

  const supabase = createServiceRoleSupabase()
  if (!supabase) return { statusCode: 503, headers, body: JSON.stringify({ error: 'Private sample storage is not configured' }) }

  if (action !== 'revoke') {
    const { data: draft, error } = await supabase
      .from('wish_sample_versions')
      .select('id, artifact_html, artifact_sha256, status')
      .eq('id', sampleId)
      .maybeSingle()
    if (error) {
      console.error('Sample integrity lookup failed:', error.message)
      return { statusCode: 503, headers, body: JSON.stringify({ error: 'Sample integrity could not be checked' }) }
    }
    if (!draft) return { statusCode: 404, headers, body: JSON.stringify({ error: 'Sample version not found' }) }
    try {
      const checked = validateSampleArtifact(draft.artifact_html)
      if (checked.sha256 !== draft.artifact_sha256) return { statusCode: 409, headers, body: JSON.stringify({ error: 'Saved sample integrity check failed' }) }
    } catch (error) {
      const message = error instanceof InvalidSampleArtifactError ? error.message : 'Saved sample integrity check failed.'
      return { statusCode: 409, headers, body: JSON.stringify({ error: message }) }
    }
  }

  let rpcName: string
  let rpcArgs: Record<string, unknown>
  if (action === 'approve') {
    rpcName = 'approve_wish_sample'
    rpcArgs = { p_sample_id: sampleId, p_actor_user_id: staffUserId }
  } else if (action === 'publish') {
    rpcName = 'publish_wish_sample'
    rpcArgs = {
      p_sample_id: sampleId,
      p_actor_user_id: staffUserId,
      p_expires_at: new Date(Date.now() + previewDurationMs()).toISOString(),
    }
  } else {
    rpcName = 'revoke_wish_sample'
    rpcArgs = { p_sample_id: sampleId, p_actor_user_id: staffUserId }
  }

  const { data, error } = await supabase.rpc(rpcName, rpcArgs)
  if (error || !data) {
    if (error?.code === 'P0001' || error?.code === '22023') {
      return { statusCode: 409, headers, body: JSON.stringify({ error: 'That sample cannot make this status transition. Refresh the staff queue.' }) }
    }
    console.error('Sample lifecycle action failed:', error?.message)
    return { statusCode: 503, headers, body: JSON.stringify({ error: 'Sample action could not be saved; confirm migration 005 is applied' }) }
  }
  return { statusCode: 200, headers, body: JSON.stringify({ sample: data }) }
}
