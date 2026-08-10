type BarkNotification = {
  title: string
  body: string
  group?: string
  url?: string
}

const DEFAULT_SERVER = 'https://api.day.app'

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
    if (!response.ok) throw new Error(`Bark returned HTTP ${response.status}`)
    return { sent: true as const }
  } catch (error) {
    console.warn(`[BARK] notification failed: ${error instanceof Error ? error.message : String(error)}`)
    return { sent: false, reason: 'request_failed' as const }
  }
}
