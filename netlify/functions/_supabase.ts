import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? ''
const privilegedKey = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
const anonKey =
  process.env.SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  ''

export const isSupabaseServerConfigured = Boolean(supabaseUrl && anonKey)

export function createServerSupabase(authHeader?: string) {
  if (!isSupabaseServerConfigured) return null

  return createClient(supabaseUrl, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: authHeader
      ? {
          headers: {
            Authorization: authHeader,
          },
        }
      : undefined,
  })
}

// Privileged staff operations must use a dedicated service-role client. Never
// fall back to the anon key here: callers use this client only after verifying
// the request user's identity and staff role.
export function createServiceRoleSupabase() {
  if (!supabaseUrl || !privilegedKey) return null

  return createClient(supabaseUrl, privilegedKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  })
}

export function getBearerToken(authHeader?: string) {
  if (authHeader === undefined) return null

  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim())
  if (!match) throw new Error('Invalid authorization header.')
  return match[1]
}

export async function getRequestUserId(authHeader?: string) {
  const token = getBearerToken(authHeader)
  if (!token) return null

  const client = createServerSupabase(authHeader)
  if (!client) throw new Error('Supabase auth verification is unavailable.')

  const { data, error } = await client.auth.getUser(token)
  if (error || !data.user) throw new Error('Invalid authorization token.')
  return data.user.id
}
