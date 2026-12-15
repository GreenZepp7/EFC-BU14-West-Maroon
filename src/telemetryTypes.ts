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

export function formatTelemetryTimestamp(value: string | null) {
  if (!value) return 'Never'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return 'Unknown'
  return parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}
