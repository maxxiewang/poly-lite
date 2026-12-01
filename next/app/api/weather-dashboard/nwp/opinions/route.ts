import { cities as entryCities } from '@/weather-entry/cities'
import { NextRequest, NextResponse } from 'next/server'

import { weatherCities } from '@/app/weather/cities'
import { localForecastTime } from '../forecast-time'
import { forecastOpinions, missingHourlyCohorts } from '../forecast-opinions'
import { summarizeNwpSource } from '../opinion-summary'
import { readQWeatherSnapshots } from '../qweather-archive'
import { readTomorrowSnapshots } from '../tomorrow-archive'

export const dynamic = 'force-dynamic'

const monitoredCities = weatherCities.filter((city) => (city.experience.score ?? -1) >= 3)

function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
}

function readOpinions(cityId: number, date: string, timezone: string, now: Date, coverageClock: string) {
  const qweatherOpinions = forecastOpinions(readQWeatherSnapshots(cityId, date, timezone, now), date, timezone)
  const tomorrowOpinions = forecastOpinions(readTomorrowSnapshots(cityId, date, timezone, now), date, timezone)
  return {
    qweather: { ...qweatherOpinions, missingHourlyCohorts: missingHourlyCohorts(qweatherOpinions.hourly, coverageClock, timezone) },
    tomorrow: { ...tomorrowOpinions, missingHourlyCohorts: missingHourlyCohorts(tomorrowOpinions.hourly, coverageClock, timezone) },
  }
}

export async function GET(request: NextRequest) {
  const cityIdParam = request.nextUrl.searchParams.get('cityId')
  const requestedDate = request.nextUrl.searchParams.get('date')
  if (cityIdParam === null && request.nextUrl.searchParams.get('overview') === '1') {
    if (requestedDate !== null && !validDate(requestedDate)) return NextResponse.json({ error: 'date 无效' }, { status: 400 })
    const now = new Date()
    return NextResponse.json({
      checkedAtUtc: now.toISOString(),
      cities: monitoredCities.filter(city => request.nextUrl.searchParams.get('scope') !== 'entry' || entryCities.some(entry => entry.id === city.id)).map((city) => {
        const localNow = localForecastTime(now.toISOString(), city.timezone)
        const today = localNow?.slice(0, 10) ?? null
        const date = requestedDate ?? today
        if (!localNow || !date || !today || date > today) return { cityId: city.id, date, status: 'unavailable' as const }
        try {
          const sources = readOpinions(city.id, date, city.timezone, now, date === today ? localNow : `${date}T23:59`)
          return { cityId: city.id, date, status: 'available' as const, sources: {
            qweather: summarizeNwpSource(sources.qweather),
            tomorrow: summarizeNwpSource(sources.tomorrow),
          } }
        } catch {
          return { cityId: city.id, date, status: 'unavailable' as const }
        }
      }),
    })
  }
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
  if (requestedDate !== null && (!validDate(requestedDate) || requestedDate > today)) return NextResponse.json({ error: 'date 必须是城市当地的今天或过去日期' }, { status: 400 })
  const date = requestedDate ?? today
  const coverageClock = date === today ? localNow : `${date}T23:59`
  try {
    const sources = readOpinions(city.id, date, city.timezone, now, coverageClock)
    return NextResponse.json({
      cityId: city.id,
      cityName: city.nameCn,
      airportCode: city.airportCode,
      score: city.experience.score,
      timezone: city.timezone,
      date,
      checkedAtUtc: now.toISOString(),
      scope: '归档中每次成功抓取的目标城市当地自然日预报；峰值只代表该次抓取在目标日期实际覆盖的时段。hourly 与网站历史档位口径一致。',
      sources,
    })
  } catch {
    return NextResponse.json({ error: '预报归档暂不可用' }, { status: 503 })
  }
}
