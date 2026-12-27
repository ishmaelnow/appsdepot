import type { Handler } from '@netlify/functions'
import { createServiceRoleSupabase, getRequestUserId } from './_supabase.ts'
import { previewDurationMs } from './_sample-artifact.ts'

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

export const handler: Handler = async event => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) }
  let userId: string | null
  try { userId = await getRequestUserId(event.headers.authorization ?? event.headers.Authorization) }
  catch { return { statusCode: 401, headers, body: JSON.stringify({ error: 'Sign in to renew this preview' }) } }
  if (!userId) return { statusCode: 401, headers, body: JSON.stringify({ error: 'Sign in to renew this preview' }) }

  let sampleId = ''
  try {
    const body = JSON.parse(event.body ?? '') as Record<string, unknown>
    if (typeof body.sampleId === 'string') sampleId = body.sampleId
  } catch { /* handled as invalid below */ }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sampleId)) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'A valid sample version is required' }) }
  }
  const supabase = createServiceRoleSupabase()
  if (!supabase) return { statusCode: 503, headers, body: JSON.stringify({ error: 'Private sample access is not configured' }) }
  const { data, error } = await supabase.rpc('renew_wish_sample', {
    p_sample_id: sampleId,
    p_actor_user_id: userId,
    p_expires_at: new Date(Date.now() + previewDurationMs()).toISOString(),
  })
  if (error || !data) {
    if (error?.code === 'P0001' || error?.code === '22023') return { statusCode: 404, headers, body: JSON.stringify({ error: 'That sample is not available to this account' }) }
    console.error('Client sample renewal failed:', error?.message)
    return { statusCode: 503, headers, body: JSON.stringify({ error: 'Preview could not be renewed; contact AppsDepot support' }) }
  }
  return { statusCode: 200, headers, body: JSON.stringify({ sample: { id: data.id, expires_at: data.expires_at } }) }
}
