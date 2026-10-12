import { NextRequest, NextResponse } from 'next/server'

import { weatherCities } from '@/app/weather/cities'
import { localForecastTime } from '../forecast-time'
import { forecastOpinions, missingHourlyCohorts } from '../forecast-opinions'
import { readQWeatherSnapshots } from '../qweather-archive'
import { readTomorrowSnapshots } from '../tomorrow-archive'

export const dynamic = 'force-dynamic'

const monitoredCities = weatherCities.filter((city) => (city.experience.score ?? -1) >= 3)

export async function GET(request: NextRequest) {
  const cityIdParam = request.nextUrl.searchParams.get('cityId')
  if (cityIdParam === null) return NextResponse.json({
    cities: monitoredCities.map(({ id, nameCn, airportCode, timezone, experience }) => ({
      cityId: id, nameCn, airportCode, timezone, score: experience.score,
    })),
  })
  if (!/^\d+$/.test(cityIdParam)) return NextResponse.json({ error: 'cityId 无效' }, { status: 400 })
  const city = monitoredCities.find((item) => item.id === Number(cityIdParam))
  if (!city) return NextResponse.json({ error: '城市不在评分 3 分及以上的观察范围内' }, { status: 404 })

  const now = new Date()
  const localNow = localForecastTime(now.toISOString(), city.timezone)
  if (!localNow) return NextResponse.json({ error: '无法计算城市当地时间' }, { status: 500 })
  const today = localNow.slice(0, 10)
  const requestedDate = request.nextUrl.searchParams.get('date')
  if (requestedDate !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
    || Number.isNaN(Date.parse(`${requestedDate}T00:00:00Z`))
    || new Date(`${requestedDate}T00:00:00Z`).toISOString().slice(0, 10) !== requestedDate
    || requestedDate > today)) return NextResponse.json({ error: 'date 必须是城市当地的今天或过去日期' }, { status: 400 })
  const date = requestedDate ?? today
  const coverageClock = date === today ? localNow : `${date}T21:00`
  try {
    const qweatherOpinions = forecastOpinions(readQWeatherSnapshots(city.id, date, city.timezone, now), date)
    const tomorrowOpinions = forecastOpinions(readTomorrowSnapshots(city.id, date, city.timezone, now), date)
    const qweather = { ...qweatherOpinions, missingHourlyCohorts: missingHourlyCohorts(qweatherOpinions.hourly, coverageClock) }
    const tomorrow = { ...tomorrowOpinions, missingHourlyCohorts: missingHourlyCohorts(tomorrowOpinions.hourly, coverageClock) }
    return NextResponse.json({
      cityId: city.id,
      cityName: city.nameCn,
      airportCode: city.airportCode,
      score: city.experience.score,
      timezone: city.timezone,
      date,
      checkedAtUtc: now.toISOString(),
      scope: '归档中每次成功抓取的 06:00–21:00 当地预报；峰值只代表该次抓取实际覆盖的剩余时段。hourly 与网站历史档位口径一致。',
      sources: { qweather, tomorrow },
    })
  } catch {
    return NextResponse.json({ error: '预报归档暂不可用' }, { status: 503 })
  }
}
