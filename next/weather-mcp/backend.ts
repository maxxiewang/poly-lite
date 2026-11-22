import { z } from 'zod'
import { weatherCities } from '../app/weather/cities'
import { hasWeatherBacktest, parseWeatherBacktestStudy } from '../app/weather/backtest-studies'
import { experienceFor } from './city-context'
import { backtestOverview } from './backtest-overview'
import { analyzeNwpPeaks } from './nwp-peaks'
import { fineArchiveSchema, fineReviewFields } from './fine-review'
import { fineCheckpoints, fineReview, FINE_STALE_MS, OBSERVATION_STALE_MS } from '../app/weather/tomorrow-fine-review'

const isoTime = z.string().datetime({ offset: true })
const price = z.number().min(0).max(1).nullable()
const marketSchema = z.object({
  id: z.string(), label: z.string(), yesPrice: price, noPrice: price,
  yesTokenId: z.string().nullable().optional(), noTokenId: z.string().nullable().optional(),
  volume: z.number().nullable(), liquidity: z.number().nullable(),
  acceptingOrders: z.boolean(), updatedAt: z.string().nullable(),
})
const cardSchema = z.object({
  city: z.object({ id: z.number().int() }), date: z.string(),
  eventHref: z.string(), eventTitle: z.string().nullable(),
  markets: z.array(marketSchema), allMarkets: z.array(marketSchema),
  metarRows: z.array(z.object({
    observedAtUtc: isoTime, observedAtLocal: z.string(),
    tempC: z.number().nullable(), dewpointC: z.number().nullable(), rawText: z.string(),
  })),
  errors: z.array(z.string()),
  dataQuality: z.object({
    marketFetchedAt: isoTime.nullable(), metarFetchedAt: isoTime.nullable(),
    metarStaleFallback: z.boolean(), marketCoverage: z.string(),
    priceBasis: z.string(), metarTimeBasis: z.string(),
  }),
})
const dashboardSchema = z.object({
  success: z.literal(true), generatedAt: isoTime,
  source: z.object({ metar: z.string(), markets: z.string() }), cards: z.array(cardSchema),
})
type Dashboard = z.infer<typeof dashboardSchema>
const nwpSchema = z.object({
  success: z.literal(true), cityId: z.number().int(), date: z.string(), timezone: z.string(),
  models: z.array(z.object({
    key: z.string(), label: z.string(), points: z.array(z.object({
      time: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/), temperature: z.number().finite(),
    })),
  })),
  errors: z.array(z.string()),
  qweatherStatus: z.string(), tomorrowStatus: z.string(), tomorrow15mStatus: z.string(),
})

export class WeatherToolError extends Error {
  constructor(public code: string, message: string) { super(message) }
}

export function requireCity(cityId: number) {
  const city = weatherCities.find((item) => item.id === cityId)
  if (!city) throw new WeatherToolError('UNKNOWN_CITY', '未知城市 ID，请先调用 list_watch_candidates。')
  return city
}

export function cityClock(timezone: string, now: Date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((part) => [part.type, part.value]))
  const minutes = Number(parts.hour) * 60 + Number(parts.minute)
  return {
    localDate: `${parts.year}-${parts.month}-${parts.day}`,
    localTime: `${parts.hour}:${parts.minute}:${parts.second}`, timezone,
    inResearchWindow: minutes >= 600 && minutes < 1020,
    researchWindow: '10:00 <= local time < 17:00; reference window only, not a buy signal',
  }
}

function ageSeconds(value: string | null, now: Date) {
  return value === null ? null : Math.floor((now.getTime() - Date.parse(value)) / 1000)
}

export class WeatherBackend {
  private baseUrl: URL
  private pending?: Promise<Dashboard>
  constructor(
    baseUrl = process.env.WEATHER_API_BASE_URL || 'http://127.0.0.1:3000',
    private fetcher: typeof fetch = fetch,
    private clock = () => new Date(),
  ) {
    this.baseUrl = new URL(baseUrl)
    // Only a local, read-only application bridge; tool arguments cannot choose URLs.
    if (this.baseUrl.protocol !== 'http:' || (!['127.0.0.1', '[::1]', 'localhost'].includes(this.baseUrl.hostname)
      && this.baseUrl.origin !== 'http://next-app:3000')
      || this.baseUrl.username || this.baseUrl.password || this.baseUrl.pathname !== '/'
      || this.baseUrl.search || this.baseUrl.hash) {
      throw new Error('WEATHER_API_BASE_URL must be http://next-app:3000 or a loopback HTTP origin, e.g. http://127.0.0.1:3000')
    }
  }

  private async getJson(path: string): Promise<unknown> {
    try {
      const response = await this.fetcher(new URL(path, this.baseUrl), {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(25_000),
        headers: { Accept: 'application/json' },
      })
      if (!response.ok) throw new WeatherToolError('UPSTREAM_HTTP_ERROR', `天气服务返回 HTTP ${response.status}；本次没有可用结果。`)
      return await response.json()
    } catch (error) {
      if (error instanceof WeatherToolError) throw error
      throw new WeatherToolError('UPSTREAM_UNAVAILABLE', '天气服务不可达、超时或返回无效 JSON；请稍后重试，不得推断为无信号。')
    }
  }

  private async dashboard() {
    // Coalesce concurrent calls but do not add another stale data cache.
    if (!this.pending) {
      this.pending = this.getJson('/api/weather-dashboard').then((data) => {
        const parsed = dashboardSchema.safeParse(data)
        if (!parsed.success) throw new WeatherToolError('INCOMPATIBLE_DASHBOARD', '天气接口字段不完整或无效，请先部署支持 MCP 的 Next.js 版本。')
        const ids = parsed.data.cards.map((card) => card.city.id)
        if (new Set(ids).size !== ids.length) throw new WeatherToolError('INVALID_DASHBOARD', '天气接口返回重复城市。')
        return parsed.data
      }).finally(() => { this.pending = undefined })
    }
    return this.pending
  }

  private async card(cityId: number) {
    const city = requireCity(cityId)
    const data = await this.dashboard()
    const card = data.cards.find((item) => item.city.id === cityId)
    if (!card) throw new WeatherToolError('CITY_DATA_MISSING', '接口缺少该城市数据；不能按未交易或无信号处理。')
    const now = this.clock()
    const time = cityClock(city.timezone, now)
    if (card.date !== time.localDate) throw new WeatherToolError('WRONG_MARKET_DATE', '缓存不属于该城市今天的市场，请稍后重试。')
    return { city, card, data, now, time }
  }

  async candidates(args: { region?: string; minScore?: number; onlyResearchWindow?: boolean }) {
    const now = this.clock()
    // Discovery works during Next.js restarts. Fetch live market state separately.
    const cities = weatherCities.map((city) => ({
      ...city, ...cityClock(city.timezone, now), experience: experienceFor(city.id),
      hasRegisteredBacktest: hasWeatherBacktest(city.id), liveMarketState: 'not_queried',
    })).filter((city) => (!args.region || city.region === args.region)
      && (args.minScore === undefined || (city.experience.score !== null && city.experience.score >= args.minScore))
      && (!args.onlyResearchWindow || city.inResearchWindow))
      .sort((a, b) => ['asia', 'europe', 'america'].indexOf(a.region) - ['asia', 'europe', 'america'].indexOf(b.region)
        || (b.experience.score ?? -1) - (a.experience.score ?? -1) || a.displayOrder - b.displayOrder)
    return { checkedAt: now.toISOString(), mode: 'observation_only', cities }
  }

  async snapshot(cityId: number, limit: 3 | 5 | 'all' = 5) {
    const { city, card, data, now, time } = await this.card(cityId)
    const fetchedAge = ageSeconds(card.dataQuality.marketFetchedAt, now)
    return {
      checkedAt: now.toISOString(), snapshotGeneratedAt: data.generatedAt, city, ...time,
      marketDate: card.date, eventTitle: card.eventTitle, eventHref: card.eventHref,
      source: data.source.markets, priceUnit: 'USD per YES/NO share, 0..1; multiply by 100 for cents',
      priceBasis: card.dataQuality.priceBasis, fetchedAt: card.dataQuality.marketFetchedAt,
      fetchAgeSeconds: fetchedAge,
      freshness: fetchedAge === null ? 'unknown' : fetchedAge < 0 || fetchedAge > 90 ? 'stale' : 'recent_fetch',
      freshnessNote: 'Recent retrieval does not establish quote freshness. updatedAt is source metadata, not an order-book timestamp.',
      marketCoverage: card.dataQuality.marketCoverage,
      markets: limit === 'all' ? card.allMarkets : card.allMarkets.slice(0, limit),
      totalActiveMarkets: card.allMarkets.length,
      returnedMarkets: limit === 'all' ? card.allMarkets.length : Math.min(limit, card.allMarkets.length),
      truncated: limit !== 'all' && card.allMarkets.length > limit,
      selection: 'Descending displayed YES price, then volume and liquidity; limit=all returns the full active panel.',
      errors: card.errors,
      unavailableCapabilities: ['executable_bid_ask', 'order_book_depth', 'continuous_price_history', 'trades', 'orders'],
      interpretation: '单次显示价快照不能证明急拉、下跌、主力换仓或可成交价格；仅用于模拟观察。',
    }
  }

  async weather(cityId: number, limit: number) {
    const { city, card, data, now, time } = await this.card(cityId)
    const fetchAge = ageSeconds(card.dataQuality.metarFetchedAt, now)
    const reports = [...card.metarRows].sort((a, b) => b.observedAtUtc.localeCompare(a.observedAtUtc))
      .map(({ observedAtUtc, observedAtLocal, ...row }) => ({
        ...row, providerReportTimeUtc: observedAtUtc, providerReportTimeLocal: observedAtLocal,
        reportAgeSeconds: ageSeconds(observedAtUtc, now),
      }))
    return {
      checkedAt: now.toISOString(), snapshotGeneratedAt: data.generatedAt, city, ...time,
      source: data.source.metar, fetchedAt: card.dataQuality.metarFetchedAt, fetchAgeSeconds: fetchAge,
      staleFallback: card.dataQuality.metarStaleFallback,
      freshness: fetchAge === null ? 'unknown' : card.dataQuality.metarStaleFallback || fetchAge < 0 || fetchAge > 120 ? 'stale' : 'recent_fetch',
      timeBasis: card.dataQuality.metarTimeBasis,
      expectedReportMinutesUtc: city.metarReportMinutes,
      scheduleNote: 'Expected schedule only; it does not guarantee publication or arrival of the next report.',
      reports: reports.slice(0, limit), totalReports: reports.length, truncated: reports.length > limit,
      errors: card.errors,
    }
  }

  async nwpPeaks(cityId: number) {
    const city = requireCity(cityId)
    const now = this.clock()
    const local = cityClock(city.timezone, now)
    const raw = await this.getJson(`/api/weather-dashboard/nwp?cityId=${cityId}`)
    const parsed = nwpSchema.safeParse(raw)
    if (!parsed.success || parsed.data.cityId !== cityId || parsed.data.date !== local.localDate
      || parsed.data.timezone !== city.timezone || new Set(parsed.data.models.map((model) => model.key)).size !== parsed.data.models.length) {
      throw new WeatherToolError('INVALID_NWP', 'NWP 接口字段、城市、日期或时区无效；本次不能推断峰值。')
    }
    return {
      checkedAt: now.toISOString(), city, marketDate: local.localDate, localTime: local.localTime,
      timezone: city.timezone, airportCoordinates: { latitude: city.latitude, longitude: city.longitude },
      sourceIssueTime: null,
      sourceIssueTimeNote: '上游未提供可验证的模型发布时间；checkedAt 仅为 MCP 获取时间。接口可能使用 5–10 分钟缓存。',
      ...analyzeNwpPeaks({
        date: local.localDate, localTime: local.localTime, isUsCity: city.country === '美国',
        models: parsed.data.models,
        statuses: { qweather: parsed.data.qweatherStatus, tomorrow: parsed.data.tomorrowStatus, tomorrow15m: parsed.data.tomorrow15mStatus },
        errors: parsed.data.errors,
      }),
    }
  }

  async fiveMinuteReview(cityId: number, date?: string, checkpointLocal?: string, decisionAtUtc?: string) {
    const city = requireCity(cityId)
    const args = z.object(fineReviewFields).safeParse({ date, checkpointLocal, decisionAtUtc })
    if (!args.success || (checkpointLocal && decisionAtUtc)) throw new WeatherToolError('INVALID_FINE_ARGUMENTS', '日期或时刻无效；checkpointLocal 与 decisionAtUtc 二选一。')
    const now = this.clock()
    const today = cityClock(city.timezone, now).localDate
    const targetDate = date ?? (decisionAtUtc ? cityClock(city.timezone, new Date(decisionAtUtc)).localDate : today)
    if (!Number.isFinite(Date.parse(`${targetDate}T00:00Z`)) || new Date(`${targetDate}T00:00Z`).toISOString().slice(0, 10) !== targetDate || targetDate > today) {
      throw new WeatherToolError('INVALID_FINE_DATE', '日期无效或晚于该城市今天。')
    }
    let decision = decisionAtUtc ? new Date(decisionAtUtc).toISOString() : null
    if (checkpointLocal) {
      const checkpoints = fineCheckpoints(targetDate, city.timezone, Date.parse(`${targetDate}T00:00Z`) + 48 * 3600_000)
      const matches = checkpoints.filter((p) => p.label.slice(0, 5) === checkpointLocal)
      if (matches.length !== 1) throw new WeatherToolError('AMBIGUOUS_FINE_TIME', '当地时刻不存在或夏令时重复，请用带明确UTC偏移的 decisionAtUtc。')
      decision = matches[0].utc
    }
    if (!decision && targetDate === today) decision = now.toISOString()
    if (decision && (Date.parse(decision) > now.getTime() || cityClock(city.timezone, new Date(decision)).localDate !== targetDate)) {
      throw new WeatherToolError('INVALID_FINE_TIME', '判断时刻晚于现在或不属于指定城市当地日期。')
    }
    const raw = await this.getJson(`/api/weather-dashboard/nwp/fine?${new URLSearchParams({ cityId: String(cityId), date: targetDate })}`)
    const parsed = fineArchiveSchema.safeParse(raw)
    if (!parsed.success || parsed.data.cityId !== cityId || parsed.data.date !== targetDate || parsed.data.timezone !== city.timezone
      || Date.parse(parsed.data.now) > now.getTime() + 60_000) {
      throw new WeatherToolError('INVALID_FINE_ARCHIVE', '5分钟归档字段、城市、日期、时区或服务时钟无效。')
    }
    const archive = parsed.data
    const clockLocal = (time: string) => {
      const local = cityClock(city.timezone, new Date(time))
      return `${local.localDate}T${local.localTime}`
    }
    // Never use archive entries timestamped after either the service or MCP read time.
    const availableThrough = Math.min(now.getTime(), Date.parse(archive.now))
    archive.snapshots = archive.snapshots.filter((s) => Date.parse(s.capturedAtUtc) <= availableThrough)
    archive.observations = archive.observations.filter((p) => Date.parse(p.firstSeenAt) <= availableThrough
      && Date.parse(p.time) <= Date.parse(p.firstSeenAt) && cityClock(city.timezone, new Date(p.time)).localDate === targetDate)
    archive.polls = archive.polls.filter((p) => Date.parse(p.capturedAtUtc) <= availableThrough)
    const metadata = {
      checkedAt: now.toISOString(), archiveReadAt: archive.now, cityId, cityName: city.nameCn, airportCode: city.airportCode,
      date: targetDate, timezone: city.timezone, providerGroup: 'tomorrow', resolutionMinutes: 5,
      mode: 'read_only_archive', captureTriggered: false, sourceIssueTime: null,
      snapshotMaxAgeMinutes: FINE_STALE_MS / 60_000, observationMaxAgeMinutes: OBSERVATION_STALE_MS / 60_000,
      coverage: {
        forecastSnapshots: archive.snapshots.length, polls: archive.polls.length,
        forecastFailures: archive.polls.filter((p) => p.forecastError !== null).length,
        observationFailures: archive.polls.filter((p) => p.observationError !== null).length,
        firstPollAtUtc: archive.polls.map((p) => p.capturedAtUtc).sort()[0] ?? null,
        latestPollAtUtc: archive.polls.map((p) => p.capturedAtUtc).sort().at(-1) ?? null,
      },
      notes: [
        '只读取既有归档，不请求新预报。缺少归档不表示没有创新高风险；归档开始前的数据不可恢复。',
        '抓取完成时间表示本归档可用时间，不是模型发布时间。Tomorrow.io 1小时、15分钟、5分钟属于同一个提供商。',
        '参考最高仅限当时已收到的当天报文；后续对照只代表可得METAR，非报文间连续最高温或市场结算值。',
        '预报是否超过参考最高是数值比较，不是创新高概率，也不是交易信号。',
      ],
    }
    if (!decision) return {
      ...metadata, status: 'checkpoint_required', review: null,
      availableSnapshots: archive.snapshots.map((s) => ({ capturedAtUtc: s.capturedAtUtc, capturedAtLocal: clockLocal(s.capturedAtUtc), pointCount: s.points.length })),
    }
    const review = fineReview(archive, decision, availableThrough)
    const boundary = Date.parse(decision)
    const until = boundary + 1800_000
    const forecastPoints = review.snapshot?.points.filter((p) => Date.parse(p.time) >= boundary
      && cityClock(city.timezone, new Date(p.time)).localDate === targetDate).map((p) => ({ ...p, timeLocal: clockLocal(p.time) })) ?? []
    const observedPoints = archive.observations.filter((p) => Date.parse(p.time) > boundary && Date.parse(p.time) <= until)
      .map((p) => ({ ...p, timeLocal: clockLocal(p.time), firstSeenAtLocal: clockLocal(p.firstSeenAt) }))
    return {
      ...metadata,
      status: !review.snapshot ? 'missing_or_stale_snapshot' : !review.complete ? 'incomplete_forecast' : review.baseline === null ? 'missing_or_stale_reference' : 'available',
      decisionAtUtc: decision, decisionAtLocal: clockLocal(decision), targetAtUtc: new Date(until).toISOString(), targetAtLocal: clockLocal(new Date(until).toISOString()),
      review: {
        snapshotCapturedAtUtc: review.snapshot?.capturedAtUtc ?? null,
        snapshotCapturedAtLocal: review.snapshot ? clockLocal(review.snapshot.capturedAtUtc) : null,
        snapshotAgeSeconds: review.snapshot ? (boundary - Date.parse(review.snapshot.capturedAtUtc)) / 1000 : null,
        referenceHighC: review.baseline, latestKnownObservationAtUtc: review.latest === null ? null : new Date(review.latest).toISOString(),
        forecast30mComplete: review.complete, forecastHighC: review.predicted,
        forecastHighTimesLocal: forecastPoints.filter((p) => Date.parse(p.time) <= until && p.temperature === review.predicted).map((p) => p.timeLocal),
        forecastExceedsReference: review.predictedNewHigh,
        observedReportHighC: review.observed, receivedReportsExceedReference: review.observedNewHigh,
        horizonElapsed: review.settled, observedThroughUtc: review.verifiedThrough === null ? null : new Date(review.verifiedThrough).toISOString(),
        targetForecastC: review.predictedTarget?.temperature ?? null, targetObservedC: review.target?.temperature ?? null,
        targetErrorC: review.predictedTarget && review.target ? review.predictedTarget.temperature - review.target.temperature : null,
        forecastPoints, observedPoints,
      },
    }
  }
  private async loadStudy(cityId: number) {
    const city = requireCity(cityId)
    if (!hasWeatherBacktest(cityId)) throw new WeatherToolError('BACKTEST_NOT_REGISTERED', '该城市未注册统一口径回测；不是零收益或没有信号。')
    const raw = await this.getJson(`/api/weather-backtests/${cityId}`)
    const envelope = z.object({ success: z.literal(true), city: z.object({ id: z.literal(cityId) }), study: z.unknown() }).safeParse(raw)
    const study = envelope.success ? parseWeatherBacktestStudy(envelope.data.study) : null
    if (!study || study.analysis_population.method !== 'all_settled_market_days') {
      throw new WeatherToolError('INVALID_BACKTEST', '回测格式无效或不属于全样本描述性统计。')
    }
    return { city, study }
  }

  async overview(cityId: number, currentPriceCents?: number) {
    const { city, study } = await this.loadStudy(cityId)
    const now = this.clock()
    const { grid: _grid, ...metadata } = study
    return {
      checkedAt: now.toISOString(), city, ...metadata,
      overview: backtestOverview(study, cityClock(city.timezone, now).localTime, currentPriceCents),
    }
  }

  async backtest(cityId: number, checkpointLocal?: string, thresholdCents?: number) {
    const { city, study } = await this.loadStudy(cityId)
    // Retain audit/coverage fields from the original summary, including archive
    // exclusions and selected replay status counts; never turn missing days into losses.
    const { grid, ...metadata } = study
    const filtered = grid.filter((point) => (!checkpointLocal || point.checkpoint_local === checkpointLocal)
      && (thresholdCents === undefined || point.threshold_cents === thresholdCents))
    const hasFilter = checkpointLocal !== undefined || thresholdCents !== undefined
    return {
      checkedAt: this.clock().toISOString(), city, ...metadata,
      grid: hasFilter ? filtered : [], gridTotalPoints: grid.length,
      gridReturnedPoints: hasFilter ? filtered.length : 0,
      gridNote: hasFilter ? '仅返回精确匹配条件的网格；空数组表示没有匹配结果。' : '默认只返回摘要；指定 checkpointLocal 或 thresholdCents 查询网格，避免一次载入全部数据。',
      interpretation: '全样本描述性历史显示价代理收益；不是可成交收益，也不是未来盈利预测。单条规则每天至多一笔，不叠加相邻网格收益。',
    }
  }

  async context(cityId: number) {
    const city = requireCity(cityId)
    return {
      checkedAt: this.clock().toISOString(), city, experience: experienceFor(cityId),
      hasRegisteredBacktest: hasWeatherBacktest(cityId),
      observationState: null,
      observationStateNote: '尚未接入观察计划、历史决策或 Telegram 反馈存储。',
      capabilities: { readOnly: true, trading: false, scheduling: false, learningWrites: false },
    }
  }
}
