import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js'
import type { Database } from '../src/database.types.ts'

export function jsonResponse(status: number, body: Record<string, unknown>) {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store' },
  })
}

export type AdminAuthResult =
  | { response: Response }
  | { adminClient: SupabaseClient<Database>; user: User }

export async function getAdminClient(request: Request): Promise<AdminAuthResult> {
  const supabaseUrl = process.env.VITE_SUPABASE_URL?.trim()
  const publishableKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
  const allowedAdmins = (process.env.MESSAGES_ADMIN_EMAILS ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean)

  if (!supabaseUrl || !publishableKey || !allowedAdmins.length) {
    return { response: jsonResponse(503, { error: 'Administration is not configured.' }) }
  }

  const authorization = request.headers.get('authorization')
  const accessToken = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]
  if (!accessToken) return { response: jsonResponse(401, { error: 'Sign in is required.' }) }

  const authClient = createClient<Database>(supabaseUrl, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: { user }, error: authError } = await authClient.auth.getUser(accessToken)
  if (authError || !user) return { response: jsonResponse(401, { error: 'Your sign-in has expired.' }) }

  if (!user.email || !user.email_confirmed_at || !allowedAdmins.includes(user.email.toLowerCase())) {
    return { response: jsonResponse(403, { error: 'Administrator access is required.' }) }
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!serviceRoleKey) {
    return { response: jsonResponse(503, { error: 'Administration is not configured.' }) }
  }

  const adminClient = createClient<Database>(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  return { adminClient, user }
}
