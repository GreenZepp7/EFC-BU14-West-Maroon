import { getAdminClient, jsonResponse } from '../server/adminAuth.ts'
import { getAiTelemetrySummary, getDashboardVisitorSummary } from '../server/aiTelemetry.ts'

export async function GET(request: Request) {
  try {
    const result = await getAdminClient(request)
    if ('response' in result) return result.response

    const [aiTelemetry, dashboardVisitorsResult] = await Promise.all([
      getAiTelemetrySummary(result.adminClient, { includeClients: true }),
      getDashboardVisitorSummary(result.adminClient).then(
        (dashboardVisitors) => ({ dashboardVisitors, dashboardVisitorsError: null }),
        (error: unknown) => {
          console.error('Season dashboard telemetry load failed:', error)
          return { dashboardVisitors: null, dashboardVisitorsError: 'Could not load season dashboard analytics.' }
        },
      ),
    ])
    return jsonResponse(200, { aiTelemetry, ...dashboardVisitorsResult })
  } catch (error) {
    console.error('AI telemetry load failed:', error)
    return jsonResponse(500, { error: 'Could not load AI assistant telemetry.' })
  }
}
