import { createServiceRoleSupabase, getBearerToken, getRequestUserId } from './_supabase.ts'

export class StaffAuthorizationError extends Error {
  public readonly statusCode: 401 | 403 | 503

  constructor(statusCode: 401 | 403 | 503, message: string) {
    super(message)
    this.statusCode = statusCode
    this.name = 'StaffAuthorizationError'
  }
}

/**
 * Resolve an authenticated user and verify staff permission from the protected
 * profile row. The browser token and user-editable metadata are never treated
 * as evidence of staff permission.
 */
export async function requireStaffUser(authHeader?: string): Promise<string> {
  try {
    if (!getBearerToken(authHeader)) {
      throw new StaffAuthorizationError(401, 'Authentication is required.')
    }
  } catch (error) {
    if (error instanceof StaffAuthorizationError) throw error
    throw new StaffAuthorizationError(401, 'Authentication is required.')
  }

  let userId: string | null
  try {
    userId = await getRequestUserId(authHeader)
  } catch {
    throw new StaffAuthorizationError(401, 'The authentication token is invalid.')
  }
  if (!userId) throw new StaffAuthorizationError(401, 'Authentication is required.')

  const serviceClient = createServiceRoleSupabase()
  if (!serviceClient) {
    throw new StaffAuthorizationError(503, 'Staff authorization is not configured.')
  }

  const { data, error } = await serviceClient
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .maybeSingle()

  if (error) {
    throw new StaffAuthorizationError(503, 'Staff authorization could not be verified.')
  }
  if (data?.role !== 'admin') {
    throw new StaffAuthorizationError(403, 'Staff permission is required.')
  }

  return userId
}
