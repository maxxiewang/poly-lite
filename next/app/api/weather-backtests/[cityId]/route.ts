import { readFile } from 'fs/promises'
import path from 'path'

import { weatherCities } from '@/app/weather/cities'
import { WEATHER_BACKTEST_FILES, parseWeatherBacktestStudy } from '@/app/weather/backtest-studies'
import { NextRequest, NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(_request: NextRequest, { params }: { params: { cityId: string } }) {
  const cityId = Number(params.cityId)
  const city = weatherCities.find((item) => item.id === cityId)
  const filename = WEATHER_BACKTEST_FILES[cityId]
  if (!city || !filename) return NextResponse.json({ success: false, error: '该城市暂无完整回测数据' }, { status: 404 })

  try {
    const reportPath = path.join(process.cwd(), '..', 'output', 'weather', filename)
    const study = parseWeatherBacktestStudy(JSON.parse(await readFile(reportPath, 'utf8')))
    if (!study) throw new Error('invalid study schema')
    return NextResponse.json({ success: true, city: { id: city.id, nameCn: city.nameCn, airportCode: city.airportCode, timezone: city.timezone }, study })
  } catch {
    return NextResponse.json({ success: false, error: '回测数据文件不可用或格式无效' }, { status: 503 })
  }
}
