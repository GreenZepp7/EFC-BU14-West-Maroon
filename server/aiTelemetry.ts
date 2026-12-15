import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import type { Database } from '../src/database.types.ts'

const clientIdSchema = z.string().uuid()
const TELEMETRY_TIMEOUT_MS = 1500
const DAY_MS = 24 * 60 * 60 * 1000

export type AiTelemetryClientSummary = {
  clientIdPrefix: string
  firstSeenAt: string
  lastSeenAt: string
  requestCount: number
}

export type AiTelemetrySummary = {
  tableReady: boolean
  distinctUsers: number
  activeLast7Days: number
  activeLast30Days: number
  totalRequests: number
  lastUsedAt: string | null
  clients: AiTelemetryClientSummary[]
}

let cachedConfigKey = ''
let cachedAdminClient: SupabaseClient<Database> | null = null

function getAdminClient() {
  const supabaseUrl = process.env.VITE_SUPABASE_URL?.trim()
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!supabaseUrl || !serviceRoleKey) return null

  const configKey = `${supabaseUrl}\n${serviceRoleKey}`
  if (!cachedAdminClient || cachedConfigKey !== configKey) {
    cachedConfigKey = configKey
    cachedAdminClient = createClient<Database>(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
  }
  return cachedAdminClient
}

/**
 * Record an anonymous AI assistant client UUID without storing message content.
 * Failures are logged and ignored so telemetry never blocks chat responses.
 */
export async function recordAiAssistantUser(rawClientId: string | null) {
  const parsed = clientIdSchema.safeParse(rawClientId?.trim())
  if (!parsed.success) return

  const adminClient = getAdminClient()
  if (!adminClient) return

  let timeoutId: ReturnType<typeof setTimeout> | undefined
  try {
    const rpcPromise = adminClient
      .rpc('record_ai_assistant_user', { p_client_id: parsed.data })
      .then(({ error }) => {
        if (error) console.warn('Could not record AI assistant telemetry:', error.message)
      })
    const timeoutPromise = new Promise<void>((resolve) => {
      timeoutId = setTimeout(resolve, TELEMETRY_TIMEOUT_MS)
    })
    await Promise.race([rpcPromise, timeoutPromise])
  } catch (error) {
    console.warn('Could not record AI assistant telemetry:', error)
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
  }
}

export async function getAiTelemetrySummary(
  adminClient: SupabaseClient<Database>,
  options: { includeClients?: boolean } = {},
): Promise<AiTelemetrySummary> {
  const { data, error } = await adminClient
    .from('ai_assistant_users')
    .select('client_id, first_seen_at, last_seen_at, request_count')
    .order('last_seen_at', { ascending: false })

  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') {
      return {
        tableReady: false,
        distinctUsers: 0,
        activeLast7Days: 0,
        activeLast30Days: 0,
        totalRequests: 0,
        lastUsedAt: null,
        clients: [],
      }
    }
    throw error
  }

  const rows = data ?? []
  const now = Date.now()
  const sevenDaysAgo = now - 7 * DAY_MS
  const thirtyDaysAgo = now - 30 * DAY_MS

  let activeLast7Days = 0
  let activeLast30Days = 0
  let totalRequests = 0

  for (const row of rows) {
    totalRequests += row.request_count
    const lastSeenMs = Date.parse(row.last_seen_at)
    if (!Number.isNaN(lastSeenMs)) {
      if (lastSeenMs >= sevenDaysAgo) activeLast7Days += 1
      if (lastSeenMs >= thirtyDaysAgo) activeLast30Days += 1
    }
  }

  return {
    tableReady: true,
    distinctUsers: rows.length,
    activeLast7Days,
    activeLast30Days,
    totalRequests,
    lastUsedAt: rows[0]?.last_seen_at ?? null,
    clients: options.includeClients
      ? rows.slice(0, 200).map((row) => ({
        clientIdPrefix: row.client_id.slice(0, 8),
        firstSeenAt: row.first_seen_at,
        lastSeenAt: row.last_seen_at,
        requestCount: row.request_count,
      }))
      : [],
  }
}
