type BarkNotification = {
  title: string
  body: string
  group?: string
  url?: string
}

const DEFAULT_SERVER = 'https://api.day.app'
const MAX_ATTEMPTS = 3

function barkEndpoint() {
  const key = process.env.BARK_KEY?.trim()
  if (!key) return null
  const server = (process.env.BARK_SERVER?.trim() || DEFAULT_SERVER).replace(/\/+$/, '')
  return `${server}/${encodeURIComponent(key)}`
}

/**
 * Best-effort only: a notification outage must never delay or change a trade.
 */
export async function sendBarkNotification(notification: BarkNotification) {
  const endpoint = barkEndpoint()
  if (!endpoint) return { sent: false, reason: 'bark_not_configured' as const }
  let lastError = 'unknown error'
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: notification.title,
          body: notification.body,
          group: notification.group,
          url: notification.url,
          level: 'timeSensitive',
        }),
        signal: AbortSignal.timeout(5_000),
      })
      const payload = await response.json().catch(() => null) as { code?: number; message?: string } | null
      if (!response.ok) throw new Error(`Bark returned HTTP ${response.status}${payload?.message ? `: ${payload.message}` : ''}`)
      if (payload?.code != null && payload.code !== 200) throw new Error(`Bark returned code ${payload.code}${payload.message ? `: ${payload.message}` : ''}`)
      return { sent: true as const }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      if (attempt < MAX_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, attempt * 500))
    }
  }
  console.warn(`[BARK] notification failed after ${MAX_ATTEMPTS} attempts: ${lastError}`)
  return { sent: false, reason: 'request_failed' as const }
}
