import { z } from 'zod'

import { weatherCities } from '../app/weather/cities'
import { localForecastTime } from '../app/api/weather-dashboard/nwp/forecast-time'

const monitoredCities = weatherCities.filter((city) => (city.experience.score ?? -1) >= 3)
const isoTime = z.string().datetime({ offset: true })
const peak = z.object({
  temperatureC: z.number().finite(), firstLocal: z.string(), lastLocal: z.string(),
  tiedHoursLocal: z.array(z.string()),
})
const capture = z.object({
  capturedAtUtc: isoTime, capturedAtLocal: z.string(),
  firstCoveredLocal: z.string().nullable(), lastCoveredLocal: z.string().nullable(),
  peak: peak.nullable(),
})
const sourceSummary = z.object({
  status: z.enum(['available', 'no_archive']), captureCount: z.number().int().nonnegative(),
  hourlyCount: z.number().int().nonnegative(), missingHourlyCohorts: z.array(z.string()),
  current: capture.nullable(), firstPeak: peak.nullable(), previousPeak: peak.nullable(),
  lastHourly: z.object({ hourLocal: z.string(), capturedAtLocal: z.string(), peak: peak.nullable() }).nullable(),
  notableChanges: z.array(z.object({
    capturedAtUtc: isoTime, capturedAtLocal: z.string(), peakTimeChanged: z.boolean(),
    temperatureChangeC: z.number().finite(), beforePeak: peak, afterPeak: peak,
  })),
  briefPeakTimeShifts: z.array(z.object({
    capturedAtLocal: z.string(), revertedAtLocal: z.string(), peak,
  })),
})
const sourcePair = z.object({ qweather: sourceSummary, tomorrow: sourceSummary })
const overview = z.object({ checkedAtUtc: isoTime, cities: z.array(z.object({
  cityId: z.number().int(), date: z.string().nullable(), status: z.enum(['available', 'unavailable']),
  sources: sourcePair.optional(),
})) })
const historyCapture = capture.extend({ pointCount: z.number().int().nonnegative() })
const historySource = z.object({
  captureCount: z.number().int().nonnegative(), latestCapture: historyCapture.nullable(),
  hourly: z.array(historyCapture.extend({ hourLocal: z.string() })),
  captures: z.array(historyCapture), missingHourlyCohorts: z.array(z.string()),
})
const history = z.object({
  cityId: z.number().int(), cityName: z.string(), date: z.string(), timezone: z.string(),
  checkedAtUtc: isoTime, sources: z.object({ qweather: historySource, tomorrow: historySource }),
})
const localMinute = z.string().regex(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/)
const modelPeakSource = z.object({
  status: z.enum(['available', 'no_today', 'failed', 'unconfigured']),
  capturedAtUtc: isoTime.nullable(), capturedAtLocal: localMinute.nullable(), peak: peak.nullable(),
}).superRefine((source, context) => {
  const hasCapture = source.capturedAtUtc !== null && source.capturedAtLocal !== null
  const valid = source.status === 'failed' || source.status === 'unconfigured'
    ? source.capturedAtUtc === null && source.capturedAtLocal === null && source.peak === null
    : hasCapture && (source.status === 'available' ? source.peak !== null : source.peak === null)
  if (!valid) context.addIssue({ code: 'custom', message: '模型状态、峰值和抓取时间不一致' })
})
const modelPeaks = z.object({
  success: z.literal(true), cityId: z.number().int(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sources: z.object({
    ecmwf_ifs: modelPeakSource, dwd_icon: modelPeakSource,
    qweather: modelPeakSource.optional(), tomorrow: modelPeakSource.optional(),
  }),
})

export class NwpWatchError extends Error {
  constructor(public code: string, message: string) { super(message) }
}

function cityFor(cityId: number) {
  const city = monitoredCities.find((item) => item.id === cityId)
  if (!city) throw new NwpWatchError('CITY_NOT_MONITORED', '该城市不在评分 3 分及以上的观察范围；先查询概览中的城市 ID。')
  return city
}

export class NwpWatchBackend {
  private baseUrl: URL

  constructor(baseUrl = process.env.WEATHER_API_BASE_URL || 'http://127.0.0.1:3000',
    private fetcher: typeof fetch = fetch, private clock = () => new Date()) {
    this.baseUrl = new URL(baseUrl)
    if (this.baseUrl.protocol !== 'http:' || (!['127.0.0.1', '[::1]', 'localhost'].includes(this.baseUrl.hostname)
      && this.baseUrl.origin !== 'http://next-app:3000')
      || this.baseUrl.username || this.baseUrl.password || this.baseUrl.pathname !== '/'
      || this.baseUrl.search || this.baseUrl.hash) {
      throw new Error('WEATHER_API_BASE_URL must be http://next-app:3000 or a loopback HTTP origin')
    }
  }

  private async read(path: string) {
    try {
      const response = await this.fetcher(new URL(path, this.baseUrl), {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(25_000),
        headers: { Accept: 'application/json' },
      })
      if (!response.ok) throw new NwpWatchError('UPSTREAM_HTTP_ERROR', `预报接口返回 HTTP ${response.status}；本次不能推断预报意见。`)
      return await response.json() as unknown
    } catch (error) {
      if (error instanceof NwpWatchError) throw error
      throw new NwpWatchError('UPSTREAM_UNAVAILABLE', '本机预报接口不可达、超时或返回无效 JSON；不能把失败当作没有变化。')
    }
  }

  async modelPeaks(cityId: number) {
    const city = cityFor(cityId)
    const parsed = modelPeaks.safeParse(await this.read(`/api/weather-dashboard/nwp/model-peaks?cityId=${cityId}&providers=1`))
    const now = this.clock()
    const today = localForecastTime(now.toISOString(), city.timezone)!.slice(0, 10)
    if (!parsed.success || parsed.data.cityId !== cityId || parsed.data.date !== today) {
      throw new NwpWatchError('INVALID_MODEL_PEAKS', '模型摘要字段、城市或当地日期无效；不能推断峰值。')
    }
    for (const [key, source] of Object.entries(parsed.data.sources)) {
      if (!source) continue
      if (source.capturedAtUtc !== null && (Date.parse(source.capturedAtUtc) > now.getTime() + 60_000
        || localForecastTime(source.capturedAtUtc, city.timezone) !== source.capturedAtLocal
        || !source.capturedAtLocal!.startsWith(`${today}T`))) {
        throw new NwpWatchError('INVALID_MODEL_PEAKS', '模型抓取时间与城市时区或当前日期不一致。')
      }
      if (source.peak) {
        const times = source.peak.tiedHoursLocal
        const publicModel = key === 'ecmwf_ifs' || key === 'dwd_icon'
        if (!times.length || times.some((time) => !/^(?:0[6-9]|1\d|2[01]):[0-5]\d$/.test(time) || time > '21:00'
          || (publicModel && !time.endsWith(':00'))
          || `${today}T${time}` < source.capturedAtLocal!)
          || times.some((time, index) => index > 0 && time <= times[index - 1])
          || source.peak.firstLocal !== times[0] || source.peak.lastLocal !== times.at(-1)) {
          throw new NwpWatchError('INVALID_MODEL_PEAKS', '模型峰值时段无效或早于当次抓取时间。')
        }
      }
    }
    const { ecmwf_ifs, dwd_icon, qweather, tomorrow } = parsed.data.sources
    function describe(source: z.infer<typeof modelPeakSource>, provider: string, dataSource: string) {
      const fetchAgeSeconds = source.capturedAtUtc === null ? null : Math.floor((now.getTime() - Date.parse(source.capturedAtUtc)) / 1000)
      return {
        provider, dataSource, ...source, fetchAgeSeconds,
        freshness: fetchAgeSeconds === null ? 'unknown' : fetchAgeSeconds < 0 || fetchAgeSeconds >= 600 ? 'stale' : 'recent_fetch',
      }
    }
    return {
      checkedAtUtc: now.toISOString(), cityId, cityName: city.nameCn, airportCode: city.airportCode,
      timezone: city.timezone, score: city.experience.score, date: parsed.data.date,
      mode: 'current_forecast_snapshot', historyAvailable: false, mayFetchOnCacheMiss: true,
      cacheMaxAgeMinutes: 10, sourceIssueTime: null,
      peakMeaning: '当次抓取覆盖的城市当地剩余06:00–21:00有效小时点中的最高温；不是实测或创新高概率。',
      notes: [
        '抓取时间是Next.js成功获取预报的时间；缓存有效期10分钟。',
        '和风及Tomorrow.io的历史记录由get_nwp_city_history提供；ECMWF和DWD只有当前摘要。',
        '缓存缺失或过期时Next.js可能请求新预报；失败或没有剩余点不表示模型一致或没有升温风险。',
      ],
      sources: {
        ecmwf_ifs: describe(ecmwf_ifs, 'ECMWF', 'Open-Meteo'),
        dwd_icon: describe(dwd_icon, 'DWD', 'Open-Meteo'),
        ...(qweather && { qweather: describe(qweather, '和风天气', 'QWeather') }),
        ...(tomorrow && { tomorrow: describe(tomorrow, 'Tomorrow.io', 'Tomorrow.io') }),
      },
    }
  }

  async overview() {
    const parsed = overview.safeParse(await this.read('/api/weather-dashboard/nwp/opinions?overview=1'))
    if (!parsed.success || parsed.data.cities.length !== monitoredCities.length
      || new Set(parsed.data.cities.map((item) => item.cityId)).size !== monitoredCities.length
      || parsed.data.cities.some((item) => !monitoredCities.some((city) => city.id === item.cityId)
        || (item.status === 'available' && !item.sources))) {
      throw new NwpWatchError('INVALID_OVERVIEW', '预报概览格式或城市范围不完整；请检查 Next.js 部署版本。')
    }
    return {
      checkedAtUtc: parsed.data.checkedAtUtc,
      scope: '评分 3 分及以上的城市；两家服务分别列出，缺失和接口故障不是无变化。',
      cities: parsed.data.cities.map((item) => {
        const city = cityFor(item.cityId)
        return {
          cityId: item.cityId, cityName: city.nameCn, timezone: city.timezone, score: city.experience.score,
          date: item.date, status: item.status,
          sources: item.sources && Object.fromEntries((['qweather', 'tomorrow'] as const).map((name) => {
            const source = item.sources![name]
            return [name, {
              status: source.status, captureCount: source.captureCount, hourlyCount: source.hourlyCount,
              missingHourlyCohorts: source.missingHourlyCohorts,
              current: source.current, firstPeak: source.firstPeak, previousPeak: source.previousPeak,
              lastHourly: source.lastHourly,
              notableChangeCount: source.notableChanges.length,
              recentNotableChanges: source.notableChanges.slice(-3),
              briefPeakTimeShiftCount: source.briefPeakTimeShifts.length,
              recentBriefPeakTimeShifts: source.briefPeakTimeShifts.slice(-3),
            }]
          })),
        }
      }),
    }
  }

  async cityHistory(cityId: number, date?: string) {
    const city = cityFor(cityId)
    const query = new URLSearchParams({ cityId: String(cityId) })
    if (date !== undefined) query.set('date', date)
    const parsed = history.safeParse(await this.read(`/api/weather-dashboard/nwp/opinions?${query}`))
    if (!parsed.success || parsed.data.cityId !== cityId || parsed.data.timezone !== city.timezone
      || (date !== undefined && parsed.data.date !== date)) {
      throw new NwpWatchError('INVALID_HISTORY', '单城预报历史格式、城市、日期或时区不匹配；不能推断预报意见。')
    }
    return {
      cityId, cityName: city.nameCn, score: city.experience.score,
      date: parsed.data.date, timezone: parsed.data.timezone, checkedAtUtc: parsed.data.checkedAtUtc,
      peakMeaning: '每次抓取实际覆盖的当日剩余时段内的最高温；抓取时间不是模型发布时间。',
      sources: Object.fromEntries((['qweather', 'tomorrow'] as const).map((name) => {
        const source = parsed.data.sources[name]
        return [name, {
          captureCount: source.captureCount, missingHourlyCohorts: source.missingHourlyCohorts,
          latestCapture: source.latestCapture,
          hourly: source.hourly,
          captures: source.captures,
        }]
      })),
    }
  }
}
