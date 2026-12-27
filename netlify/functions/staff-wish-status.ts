import type { Handler } from '@netlify/functions'
import { createServiceRoleSupabase } from './_supabase.ts'
import { requireStaffUser, StaffAuthorizationError } from './_staff-auth.ts'

const WISH_STATUSES = ['new', 'reviewing', 'accepted', 'planned', 'built', 'declined'] as const
type WishStatus = typeof WISH_STATUSES[number]

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const JSON_HEADERS = {
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json',
}

function json(statusCode: number, body: Record<string, unknown>) {
  return { statusCode, headers: JSON_HEADERS, body: JSON.stringify(body) }
}

export const handler: Handler = async event => {
  if (event.httpMethod !== 'PATCH') return json(405, { error: 'Method not allowed' })

  try {
    await requireStaffUser(event.headers.authorization ?? event.headers.Authorization)
  } catch (error) {
    if (error instanceof StaffAuthorizationError) return json(error.statusCode, { error: error.message })
    console.error('Staff wish status authorization failed:', error)
    return json(503, { error: 'Staff authorization is unavailable' })
  }

  let body: unknown
  try {
    body = JSON.parse(event.body ?? '')
  } catch {
    return json(400, { error: 'A valid JSON request body is required' })
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json(400, { error: 'A valid JSON request body is required' })
  }

  const wishId = 'wishId' in body && typeof body.wishId === 'string' ? body.wishId : ''
  const status = 'status' in body && typeof body.status === 'string' ? body.status : ''
  if (!UUID_PATTERN.test(wishId)) return json(400, { error: 'A valid wish ID is required' })
  if (!WISH_STATUSES.includes(status as WishStatus)) return json(400, { error: 'Unsupported wish status' })

  const supabase = createServiceRoleSupabase()
  if (!supabase) return json(503, { error: 'Staff data access is not configured' })

  const { data, error } = await supabase
    .from('app_wishes')
    .update({ status })
    .eq('id', wishId)
    .select('id, status, updated_at')
    .maybeSingle()

  if (error) {
    console.error('Staff wish status update failed:', error.message)
    return json(503, { error: 'Wish status could not be updated' })
  }
  if (!data) return json(404, { error: 'Wish not found' })

  return json(200, { wish: data })
}
