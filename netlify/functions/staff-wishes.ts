import type { Handler } from '@netlify/functions'
import { createServiceRoleSupabase } from './_supabase.ts'
import { requireStaffUser, StaffAuthorizationError } from './_staff-auth.ts'

const DEFAULT_LIMIT = 25
const MAX_LIMIT = 100
const MAX_OFFSET = 1_000_000

function parsePageValue(value: string | undefined, fallback: number, minimum: number, maximum: number) {
  if (!value || !/^\d+$/.test(value)) return fallback
  return Math.min(Math.max(Number(value), minimum), maximum)
}

export const handler: Handler = async event => {
  const headers = { 'Cache-Control': 'no-store' }
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) }
  }

  try {
    await requireStaffUser(event.headers.authorization ?? event.headers.Authorization)
  } catch (error) {
    if (error instanceof StaffAuthorizationError) {
      return { statusCode: error.statusCode, headers, body: JSON.stringify({ error: error.message }) }
    }
    console.error('Staff wish authorization failed:', error)
    return { statusCode: 503, headers, body: JSON.stringify({ error: 'Staff authorization is unavailable' }) }
  }

  const supabase = createServiceRoleSupabase()
  if (!supabase) {
    return { statusCode: 503, headers, body: JSON.stringify({ error: 'Staff data access is not configured' }) }
  }

  const limit = parsePageValue(event.queryStringParameters?.limit, DEFAULT_LIMIT, 1, MAX_LIMIT)
  const offset = parsePageValue(event.queryStringParameters?.offset, 0, 0, MAX_OFFSET)

  const { data, error } = await supabase
    .from('app_wishes')
    .select('id, wish_number, customer_user_id, title, category_name, description, target_users, features, inspiration, budget_range, timeline, name, email, company, status, created_at, updated_at')
    .order('created_at', { ascending: false })
    .range(offset, offset + limit)

  if (error) {
    console.error('Staff wish queue query failed:', error.message)
    return { statusCode: 503, headers, body: JSON.stringify({ error: 'Wish queue is unavailable' }) }
  }

  const rows = data ?? []
  const wishes = rows.slice(0, limit)
  const wishIds = wishes.map(wish => wish.id).filter(id => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))
  const { data: samples, error: samplesError } = wishIds.length
    ? await supabase
      .from('wish_sample_versions')
      .select('id, wish_id, version_number, provider, model, generation_instructions, generation_started_at, generation_completed_at, generation_duration_ms, instruction_revision, usage_metadata, estimated_cost, status, created_at, approved_at, published_at, expires_at')
      .in('wish_id', wishIds)
      .order('version_number', { ascending: false })
    : { data: [], error: null }
  if (samplesError) {
    // Migration 005 may not be applied yet; staff can still inspect the queue.
    console.error('Staff wish sample history query failed:', samplesError.message)
  }
  const samplesByWish = new Map<string, typeof samples>()
  for (const sample of samples ?? []) {
    const list = samplesByWish.get(sample.wish_id) ?? []
    list.push(sample)
    samplesByWish.set(sample.wish_id, list)
  }
  const wishesWithSamples = wishes.map(wish => ({ ...wish, sample_versions: samplesByWish.get(wish.id) ?? [] }))
  return {
    statusCode: 200,
    headers,
    body: JSON.stringify({
      wishes: wishesWithSamples,
      pagination: {
        limit,
        offset,
        hasMore: rows.length > limit,
      },
    }),
  }
}
