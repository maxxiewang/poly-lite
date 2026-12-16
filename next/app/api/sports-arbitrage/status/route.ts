import { latestScan, openArchive, staleMs } from '@/sports-arbitrage/archive'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export async function GET() {
  const db = openArchive()
  try {
    const snapshot = latestScan(db)
    const fresh = snapshot && Date.now() - snapshot.at <= (snapshot.live ? 10000 : staleMs)
    return Response.json(
      { snapshot: fresh ? snapshot : null, lastAt: snapshot?.at ?? null },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } finally {
    db.close()
  }
}
