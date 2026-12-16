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

export type DashboardVisitorSummary = {
  tableReady: boolean
  dailyCounts: { day: string; distinctUsers: number }[]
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

export function formatDashboardDay(value: string) {
  const parsed = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(parsed.getTime())) return 'Unknown'
  return parsed.toLocaleDateString(undefined, {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export async function readJsonResponse<T extends { error?: string }>(
  response: Response,
  fallbackError: string,
): Promise<T> {
  const rawText = await response.text()
  let parsed: T | null = null
  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as T
    } catch {
      parsed = null
    }
  }
  if (!response.ok) {
    throw new Error(parsed?.error || `${fallbackError} (${response.status})`)
  }
  if (!parsed) {
    throw new Error(fallbackError)
  }
  return parsed
}
