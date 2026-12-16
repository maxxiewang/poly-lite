import { archivePage, observations, openArchive } from '@/sports-arbitrage/archive'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export async function GET(request: Request) {
  const p = new URL(request.url).searchParams
  const page = Number(p.get('page') ?? 1),
    id = Number(p.get('id')),
    size = Number(p.get('size'))
  const kind = p.get('kind') ?? '',
    term = p.get('term') ?? ''
  const min = Number(p.get('min') ?? 0),
    budget = Number(p.get('budget') ?? 0),
    metric = p.get('metric') ?? 'usd',
    basis = p.get('basis') ?? 'peak'
  if (
    !Number.isFinite(min) ||
    min < 0 ||
    !Number.isFinite(budget) ||
    budget < 0 ||
    (metric !== 'usd' && metric !== 'roi' && metric !== 'cents') ||
    (basis !== 'first' && basis !== 'peak' && basis !== 'last') ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 10000000 ||
    (p.has('id') && (!Number.isSafeInteger(id) || id < 1)) ||
    ![0, 5, 10, 25, 50, 100, 500].includes(size) ||
    !['', '胜负', '让分', '大小分'].includes(kind) ||
    term.length > 128
  )
    return Response.json({ error: '查询参数无效' }, { status: 400 })
  const db = openArchive()
  try {
    return Response.json(
      id
        ? observations(db, id, page)
        : archivePage(db, page, term, kind, size, { min, budget, metric, basis }, p.get('legacy') === '1'),
      {
        headers: { 'Cache-Control': 'no-store' },
      },
    )
  } finally {
    db.close()
  }
}
