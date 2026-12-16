import { scan, type Snapshot } from '@/sports-arbitrage/scan'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

let latest: Snapshot | undefined
let pending: Promise<Snapshot> | undefined
export async function GET() {
  if (!latest || Date.now() - latest.at > 10_000) {
    pending ??= scan().finally(() => {
      pending = undefined
    })
    latest = await pending
  }
  return Response.json(latest, { headers: { 'Cache-Control': 'no-store' } })
}
