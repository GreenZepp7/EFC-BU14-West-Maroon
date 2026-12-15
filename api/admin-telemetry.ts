import { getAdminClient, jsonResponse } from '../server/adminAuth.ts'
import { getAiTelemetrySummary } from '../server/aiTelemetry.ts'

export async function GET(request: Request) {
  try {
    const result = await getAdminClient(request)
    if ('response' in result) return result.response

    const aiTelemetry = await getAiTelemetrySummary(result.adminClient, { includeClients: true })
    return jsonResponse(200, { aiTelemetry })
  } catch (error) {
    console.error('AI telemetry load failed:', error)
    return jsonResponse(500, { error: 'Could not load AI assistant telemetry.' })
  }
}
