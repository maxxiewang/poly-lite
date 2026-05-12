import { weatherMarketService } from '@/services/weather-market/weather-market-service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  const encoder = new TextEncoder()
  let interval: ReturnType<typeof setInterval> | null = null
  let closed = false

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        if (closed) return
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
      }

      try {
        await weatherMarketService.ensureStarted()
        send('snapshot', weatherMarketService.getSnapshot())
      } catch (error) {
        send('error', {
          success: false,
          error: 'Unable to start weather market stream',
          detail: error instanceof Error ? error.message : 'Unknown error',
        })
      }

      interval = setInterval(() => {
        send('snapshot', weatherMarketService.getSnapshot())
      }, 1000)
    },
    cancel() {
      closed = true
      if (interval) clearInterval(interval)
    },
  })

  return new Response(stream, {
    headers: {
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'Content-Type': 'text/event-stream; charset=utf-8',
      'X-Accel-Buffering': 'no',
    },
  })
}
