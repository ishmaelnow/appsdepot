import type { Handler } from '@netlify/functions'
import { requireStaffUser, StaffAuthorizationError } from './_staff-auth.ts'

export const handler: Handler = async event => {
  const headers = { 'Cache-Control': 'no-store' }
  if (event.httpMethod !== 'GET') return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) }
  try {
    await requireStaffUser(event.headers.authorization ?? event.headers.Authorization)
    return { statusCode: 200, headers, body: JSON.stringify({ authorized: true }) }
  } catch (error) {
    if (error instanceof StaffAuthorizationError) return { statusCode: error.statusCode, headers, body: JSON.stringify({ error: error.message }) }
    console.error('Staff access check failed:', error)
    return { statusCode: 503, headers, body: JSON.stringify({ error: 'Staff access is unavailable' }) }
  }
}
