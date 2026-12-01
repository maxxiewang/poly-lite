import { NextRequest, NextResponse } from 'next/server'
import path from 'node:path'
import { cities } from '@/weather-entry/cities'
import { jsonFile, readDay, root } from '@/weather-analysts/files'
import { cityClock } from '@/weather-mcp/backend'
import { z } from 'zod'
export const dynamic = 'force-dynamic'
export async function GET(req: NextRequest, { params }: { params: { cityId: string } }) {
  const city = cities.find((c) => String(c.id) === params.cityId)
  if (!city) return NextResponse.json({ error: '未配置该城市' }, { status: 404 })
  const date = req.nextUrl.searchParams.get('date') ?? cityClock(city.timezone, new Date()).localDate
  if (!z.iso.date().safeParse(date).success) return NextResponse.json({ error: '日期无效' }, { status: 400 })
  try {
    const [record, worker] = await Promise.all([
      readDay(city.id, date),
      jsonFile(path.join(root, 'heartbeat.json')),
    ])
    return NextResponse.json({
      record,
      worker,
      online: !!worker && Date.now() - Date.parse(worker.at) < 120000,
    })
  } catch {
    return NextResponse.json({ error: '运行档案暂不可读' }, { status: 503 })
  }
}
