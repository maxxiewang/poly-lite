import { readWorker } from '@/sports-arbitrage/worker-status'
import { latestScan, openArchive, staleMs } from '@/sports-arbitrage/archive'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export async function GET() {
  const db = openArchive()
  try {
    const snapshot = latestScan(db)
    const worker = snapshot && !snapshot.live ? null : readWorker(db)
    const fresh =
      snapshot &&
      (!worker || (worker.started <= snapshot.at && worker.phase === 'running')) &&
      Date.now() - snapshot.at <= (snapshot.live ? 10000 : staleMs)
    return Response.json(
      { worker, serverAt: Date.now(), snapshot: fresh ? snapshot : null, lastAt: snapshot?.at ?? null },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } finally {
    db.close()
  }
}
