import { z } from 'zod'
import { recordDashboardVisitor } from '../server/aiTelemetry.ts'

const visitorIdSchema = z.string().uuid()

export async function POST(request: Request) {
  const visitorId = visitorIdSchema.safeParse(request.headers.get('x-dashboard-visitor-id'))
  if (!visitorId.success) return new Response(null, { status: 400 })

  const recorded = await recordDashboardVisitor(visitorId.data)
  if (!recorded) {
    return Response.json({ error: 'Could not record dashboard visit.' }, { status: 503 })
  }
  return new Response(null, { status: 204 })
}
