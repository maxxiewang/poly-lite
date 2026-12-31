import { NextRequest, NextResponse } from 'next/server'
import path from 'node:path'
import { cities } from '@/weather-entry/cities'
import { dshStopped, jsonFile, readDay, root, setDshStopped } from '@/weather-analysts/files'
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
      stopped: worker?.analysisEnabled === false || dshStopped(city.id, date),
      record,
      worker,
      online: !!worker && Date.now() - Date.parse(worker.at) < 120000,
    })
  } catch {
    return NextResponse.json({ error: '运行档案暂不可读' }, { status: 503 })
  }
}

export async function POST(req: NextRequest, { params }: { params: { cityId: string } }) {
  const site = req.headers.get('sec-fetch-site')
  const origin = req.headers.get('origin')
  const sameOrigin = site ? site === 'same-origin' : !!origin && URL.canParse(origin) && new URL(origin).host === req.headers.get('host')
  const action = req.headers.get('x-dsh-action')
  if (!sameOrigin || (action !== 'stop' && action !== 'resume')) {
    return NextResponse.json({ error: '请求来源无效' }, { status: 403 })
  }
  const city = cities.find(c => String(c.id) === params.cityId)
  if (!city) return NextResponse.json({ error: '未配置该城市' }, { status: 404 })
  const date = req.nextUrl.searchParams.get('date')
  if (!date || date !== cityClock(city.timezone, new Date()).localDate) {
    return NextResponse.json({ error: '当地市场日已变化，请刷新天气卡片' }, { status: 409 })
  }
  try {
    const worker = await jsonFile(path.join(root, 'heartbeat.json'))
    if (worker?.analysisEnabled === false) {
      return NextResponse.json({ error: 'DSH 入场分析已全局关闭' }, { status: 409 })
    }
    await setDshStopped(city.id, date, action === 'stop')
    return NextResponse.json({ stopped: dshStopped(city.id, date) })
  } catch {
    return NextResponse.json({ error: '无法保存 DSH 开关状态' }, { status: 503 })
  }
}
