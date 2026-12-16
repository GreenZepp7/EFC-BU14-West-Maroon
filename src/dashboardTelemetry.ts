const STORAGE_KEY = 'efc-dashboard-daily-visitor'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const TIME_ZONE = 'America/Los_Angeles'

let memoryVisitor: { day: string; id: string } | null = null

function currentDay() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  const day = parts.find((part) => part.type === 'day')?.value
  return `${year}-${month}-${day}`
}

function createUuid() {
  if (typeof crypto === 'undefined') return null
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()

  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function getDailyVisitorId() {
  const day = currentDay()

  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (stored) {
      const separator = stored.indexOf(':')
      const storedDay = stored.slice(0, separator)
      const storedId = stored.slice(separator + 1)
      if (separator > 0 && storedDay === day && UUID_PATTERN.test(storedId)) return storedId
    }
  } catch {
    if (memoryVisitor?.day === day) return memoryVisitor.id
  }

  if (memoryVisitor?.day === day) return memoryVisitor.id
  const id = createUuid()
  if (!id) return null

  memoryVisitor = { day, id }
  try {
    window.localStorage.setItem(STORAGE_KEY, `${day}:${id}`)
  } catch {
    // Keep an in-memory ID for browsers that block local storage.
  }
  return id
}

export async function recordDashboardVisit() {
  const visitorId = getDailyVisitorId()
  if (!visitorId) return

  const response = await fetch('/api/dashboard-visit', {
    method: 'POST',
    headers: { 'x-dashboard-visitor-id': visitorId },
    keepalive: true,
  })
  if (!response.ok) throw new Error(`Could not record dashboard visit (${response.status}).`)
}
