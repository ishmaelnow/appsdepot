import type { Handler } from '@netlify/functions'
import { createServiceRoleSupabase, getRequestUserId } from './_supabase.ts'

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

export const handler: Handler = async event => {
  if (event.httpMethod !== 'GET') return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) }
  let userId: string | null
  try { userId = await getRequestUserId(event.headers.authorization ?? event.headers.Authorization) }
  catch { return { statusCode: 401, headers, body: JSON.stringify({ error: 'Sign in to view your private samples' }) } }
  if (!userId) return { statusCode: 401, headers, body: JSON.stringify({ error: 'Sign in to view your private samples' }) }

  const supabase = createServiceRoleSupabase()
  if (!supabase) return { statusCode: 503, headers, body: JSON.stringify({ error: 'Private sample access is not configured' }) }
  const { data: wishes, error: wishError } = await supabase
    .from('app_wishes')
    .select('id, wish_number, title')
    .eq('customer_user_id', userId)
    .order('created_at', { ascending: false })
    .limit(100)
  if (wishError) {
    console.error('Client wish lookup failed:', wishError.message)
    return { statusCode: 503, headers, body: JSON.stringify({ error: 'Your wishes could not be loaded' }) }
  }
  const wishById = new Map((wishes ?? []).map(wish => [wish.id, wish]))
  if (!wishById.size) return { statusCode: 200, headers, body: JSON.stringify({ samples: [] }) }
  const { data: versions, error } = await supabase
    .from('wish_sample_versions')
    .select('id, wish_id, version_number, provider, model, created_at, published_at, expires_at')
    .in('wish_id', [...wishById.keys()])
    .eq('status', 'published')
    .order('published_at', { ascending: false })
  if (error) {
    console.error('Client sample list query failed:', error.message)
    return { statusCode: 503, headers, body: JSON.stringify({ error: 'Private samples could not be loaded; confirm migration 005 is applied' }) }
  }
  const samples = (versions ?? []).map(version => ({
    ...version,
    wish_number: wishById.get(version.wish_id)?.wish_number,
    title: wishById.get(version.wish_id)?.title,
    expired: !version.expires_at || Date.parse(version.expires_at) <= Date.now(),
  }))
  return { statusCode: 200, headers, body: JSON.stringify({ samples }) }
}
