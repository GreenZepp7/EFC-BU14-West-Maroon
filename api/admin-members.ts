import { z } from 'zod'
import { getAdminClient, jsonResponse } from '../server/adminAuth.ts'
import { getAiTelemetrySummary } from '../server/aiTelemetry.ts'

const updateSchema = z.object({
  user_id: z.string().uuid(),
  role: z.enum(['parent', 'coach', 'player']),
  active: z.boolean(),
})

export async function GET(request: Request) {
  try {
    const result = await getAdminClient(request)
    if ('response' in result) return result.response

    const [{ data, error }, aiTelemetry] = await Promise.all([
      result.adminClient
        .from('beta_members')
        .select('user_id, email, display_name, role, active, created_at')
        .order('created_at', { ascending: false }),
      getAiTelemetrySummary(result.adminClient).catch((telemetryError) => {
        console.error('Could not load AI telemetry summary:', telemetryError)
        return null
      }),
    ])
    if (error) {
      console.error('Could not load messaging members:', error)
      return jsonResponse(502, { error: 'Could not load messaging members.' })
    }

    return jsonResponse(200, { members: data, aiTelemetry })
  } catch (error) {
    console.error('Messaging member list failed:', error)
    return jsonResponse(500, { error: 'Could not load messaging members.' })
  }
}

export async function POST(request: Request) {
  try {
    const result = await getAdminClient(request)
    if ('response' in result) return result.response

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return jsonResponse(400, { error: 'The request body must be valid JSON.' })
    }

    const parsed = updateSchema.safeParse(body)
    if (!parsed.success) return jsonResponse(400, { error: 'The member update is invalid.' })

    const { user_id, role, active } = parsed.data
    const { data, error } = await result.adminClient
      .from('beta_members')
      .update({ role, active })
      .eq('user_id', user_id)
      .select('user_id, email, display_name, role, active, created_at')
      .maybeSingle()
    if (error) {
      console.error('Could not update messaging member:', error)
      return jsonResponse(502, { error: 'Could not update messaging access.' })
    }
    if (!data) return jsonResponse(404, { error: 'That user has not signed in to messaging yet.' })

    return jsonResponse(200, { member: data })
  } catch (error) {
    console.error('Messaging member update failed:', error)
    return jsonResponse(500, { error: 'Could not update messaging access.' })
  }
}
