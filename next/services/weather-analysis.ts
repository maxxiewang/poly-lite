/**
 * Weather 气象分析服务
 * 基于 Chengdu V3 架构移植到 TypeScript
 * 功能：METAR数据获取、ECMWF模型预测、铁底铁顶计算、三阶风控
 */

import axios from 'axios'

// ===============================
// 类型定义
// ===============================
export interface WeatherStationConfig {
  id: string
  name: string
  lat: number
  lon: number
  defensiveStations: string[]
  peakHeatingEnd: number
  maxRate: number
  longTermCap: number
}

export interface MetarRecord {
  time: Date
  tempC: number
  minute: number
  source: string
}

export interface MetarObservation {
  icaoId: string
  temp?: number
  dewp?: number
  relh?: number
  wspd?: number
  wdir?: number
  wxString?: string
  clouds?: Array<{ cover: string }>
  rawOb?: string
  obsTime?: string
}

export interface EcmwfForecast {
  time: Date
  temperature: number
  cloudCover: number
  humidity: number
}

export type RiskLevel = 'RED' | 'YELLOW' | 'GREEN'
export type TradingStatus = 'VETO' | 'LOCKED' | 'OBSERVATION' | 'WARNING' | 'CLEAR'

export interface WeatherAnalysisResult {
  stationId: string
  latestTemp: number
  latestTime: Date
  actualMax: number
  wuMax: number
  ecmwfBaseline: number | null
  ecmwfMax: number | null
  ecmwfMaxTime: Date | null
  ecmwfBias: number
  ironBottom: number
  ironTop: number
  predictedMax: number
  settlementCenter: number
  bracketLow: number
  bracketHigh: number
  safetyMargin: number
  riskLevel: RiskLevel
  riskMessage: string
  tradingStatus: TradingStatus
  tradingInstruction: string
  solarAltitude: number
  sentinelMessage: string
  dataStale: boolean
  dataAgeMinutes: number
  fallbackUsed: boolean
  fallbackSource?: string
  recentMetars: Array<{ time: Date; temp: number; raw: string }>
  stationReadings: Array<{ icao: string; temp: number; source: string }>
}

// ===============================
// 站点配置
// ===============================
export const STATION_CONFIGS: Record<string, WeatherStationConfig> = {
  ZUUU: {
    id: 'ZUUU',
    name: '成都双流',
    lat: 30.58,
    lon: 103.95,
    defensiveStations: ['ZUMX', 'ZUCK', 'ZUTF'],
    peakHeatingEnd: 15.5,
    maxRate: 2.5,
    longTermCap: 2.0,
  },
  ZBAA: {
    id: 'ZBAA',
    name: '北京首都',
    lat: 40.08,
    lon: 116.58,
    defensiveStations: ['ZBTK', 'ZBSJ', 'ZBTJ'],
    peakHeatingEnd: 15.5,
    maxRate: 3.0,
    longTermCap: 2.2,
  },
}

// ===============================
// 工具函数
// ===============================

export function getUniversalBracket(tempInt: number): [number, number] {
  if (tempInt % 2 === 0) {
    return [tempInt, tempInt + 1]
  }
  return [tempInt - 1, tempInt]
}

export function calculateSafetyMargin(
  rawC: number,
  bracketLow: number,
  bracketHigh: number
): number {
  const lowerCliff = bracketLow - 0.5
  const upperCliff = bracketHigh + 0.5
  return Math.min(rawC - lowerCliff, upperCliff - rawC)
}

export async function fetchWithRetry<T>(
  url: string,
  params?: Record<string, unknown>,
  retries = 3
): Promise<T | null> {
  for (let i = 0; i < retries; i++) {
    try {
      const response = await axios.get(url, {
        params,
        timeout: 10000,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.0.36',
        },
      })
      return response.data as T
    } catch (error) {
      if (i === retries - 1) {
        console.error(`[WeatherAnalysis] 请求失败: ${url}`, error)
        return null
      }
      await new Promise((resolve) => setTimeout(resolve, 2 ** i * 1000))
    }
  }
  return null
}

export function calculateSolarPosition(
  lat: number,
  lon: number,
  dt: Date
): number {
  const dayOfYear = Math.floor(
    (dt.getTime() - new Date(dt.getFullYear(), 0, 0).getTime()) / (1000 * 60 * 60 * 24)
  )
  const hour = dt.getHours() + dt.getMinutes() / 60

  const declination = 23.45 * Math.sin((Math.PI / 180) * (360 / 365) * (dayOfYear - 81))
  const solarTime = hour + (lon - 120) / 15
  const hourAngle = 15 * (solarTime - 12)

  const latRad = (lat * Math.PI) / 180
  const declRad = (declination * Math.PI) / 180
  const hourRad = (hourAngle * Math.PI) / 180

  const sinAltitude =
    Math.sin(latRad) * Math.sin(declRad) +
    Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourRad)

  return (Math.asin(Math.max(-1, Math.min(1, sinAltitude))) * 180) / Math.PI
}

// ===============================
// Open-Meteo ECMWF 预报模块
// ===============================

export interface OpenMeteoResponse {
  hourly: {
    time: string[]
    temperature_2m: number[]
    cloud_cover: number[]
    relative_humidity_2m: number[]
  }
}

export async function getOpenMeteoForecast(
  lat: number,
  lon: number
): Promise<EcmwfForecast[]> {
  const url = 'https://api.open-meteo.com/v1/forecast'
  const params = {
    latitude: lat,
    longitude: lon,
    hourly: 'temperature_2m,cloud_cover,relative_humidity_2m',
    timezone: 'Asia/Shanghai',
    forecast_days: 2,
  }

  const data = await fetchWithRetry<OpenMeteoResponse>(url, params)
  if (!data || !data.hourly) {
    return []
  }

  const { hourly } = data
  return hourly.time.map((time, i) => ({
    time: new Date(time),
    temperature: hourly.temperature_2m[i] ?? NaN,
    cloudCover: hourly.cloud_cover[i] ?? NaN,
    humidity: hourly.relative_humidity_2m[i] ?? NaN,
  }))
}

// ===============================
// METAR 数据获取
// ===============================

export interface MetarApiResponse {
  icaoId: string
  temp?: number
  dewp?: number
  relh?: number
  wspd?: number
  wdir?: number
  wxString?: string
  clouds?: Array<{ cover: string }>
  rawOb?: string
  obsTime?: string
}

export async function fetchMetarData(
  stationId: string,
  defensiveStations: string[]
): Promise<{
  records: MetarRecord[]
  observations: Map<string, MetarObservation>
  history: Array<{ time: Date; temp: number; raw: string }>
  fallbackUsed: boolean
  fallbackSource?: string
  fallbackTemp?: number
  fallbackTime?: Date
} | null> {
  const queryIds = [...defensiveStations, stationId].join(',')
  const url = 'https://aviationweather.gov/api/data/metar'
  const params = { ids: queryIds, format: 'json', hours: 24 }

  const metarData = await fetchWithRetry<MetarApiResponse[]>(url, params)
  if (!metarData) {
    return null
  }

  const records: MetarRecord[] = []
  const observations = new Map<string, MetarObservation>()
  const history: Array<{ time: Date; temp: number; raw: string }> = []
  let stationMetarLatestTime: Date | null = null

  for (const obs of metarData) {
    const icaoId = obs.icaoId
    if (!observations.has(icaoId)) {
      observations.set(icaoId, obs)
    }

    if (icaoId === stationId) {
      const tempC = obs.temp
      const timeStr = obs.obsTime
      const rawOb = obs.rawOb

      if (tempC !== undefined && tempC !== null && timeStr) {
        // obsTime 可能是 Unix 时间戳(秒)或 ISO 字符串
        const obsTime = typeof timeStr === 'number' || !isNaN(Number(timeStr))
          ? new Date(Number(timeStr) * 1000) // Unix 时间戳(秒)转毫秒
          : new Date(timeStr)
        records.push({
          time: obsTime,
          tempC,
          minute: obsTime.getMinutes(),
          source: 'METAR',
        })
        history.push({
          time: obsTime,
          temp: tempC,
          raw: rawOb || 'N/A',
        })
        stationMetarLatestTime = obsTime
      }
    }
  }

  let fallbackUsed = false
  let fallbackSource: string | undefined
  let fallbackTemp: number | undefined
  let fallbackTime: Date | undefined

  const now = new Date()
  const timeSinceLastMetar = stationMetarLatestTime
    ? (now.getTime() - stationMetarLatestTime.getTime()) / (1000 * 60)
    : 999

  // 如果主站数据超过45分钟，尝试使用备用数据
  if (timeSinceLastMetar > 45) {
    const fallbackPriority =
      stationId === 'ZUUU'
        ? ['ZUTF']
        : ['ZBSJ', 'ZBTJ', 'ZBTK']

    for (const fallbackId of fallbackPriority) {
      const fallbackObs = observations.get(fallbackId)
      if (fallbackObs?.temp !== undefined && fallbackObs.temp !== null) {
        const fallbackTimeStr = fallbackObs.obsTime
        const fbTime = fallbackTimeStr
          ? (typeof fallbackTimeStr === 'number' || !isNaN(Number(fallbackTimeStr))
            ? new Date(Number(fallbackTimeStr) * 1000)
            : new Date(fallbackTimeStr))
          : new Date()

        // 备用数据不加入 records，只用于更新最新时间和温度
        fallbackUsed = true
        fallbackSource = fallbackId
        fallbackTemp = fallbackObs.temp
        fallbackTime = fbTime
        break
      }
    }
  }

  return { records, observations, history, fallbackUsed, fallbackSource, fallbackTemp, fallbackTime }
}

// ===============================
// 铁底铁顶计算
// ===============================

export function calculateIronBounds(
  records: MetarRecord[],
  wuMax: number,
  altitude: number,
  config: WeatherStationConfig,
  sentinelMsg = '',
  overrideLatestTemp?: number
): { ironBottom: number; ironTop: number } {
  if (records.length === 0) {
    return { ironBottom: wuMax, ironTop: wuMax + 5 }
  }

  const ironBottom = wuMax
  const latest = records[records.length - 1]
  // 如果提供了覆盖温度（如备用数据），使用它；否则使用记录中的温度
  const latestTemp = overrideLatestTemp !== undefined ? overrideLatestTemp : latest.tempC
  const currentHour = latest.time.getHours() + latest.time.getMinutes() / 60

  const SENSOR_NOISE_BUFFER = 0.5
  const heatWeight = Math.max(0, Math.sin((altitude * Math.PI) / 180))

  let ironTop: number

  if (currentHour < config.peakHeatingEnd) {
    const remainingHours = config.peakHeatingEnd - currentHour
    const effectiveLimitRate = Math.min(
      config.maxRate * heatWeight * 0.85,
      config.longTermCap
    )
    const extremePotential = effectiveLimitRate * remainingHours
    ironTop = latestTemp + extremePotential + SENSOR_NOISE_BUFFER
  } else {
    ironTop = Math.max(ironBottom, latestTemp + SENSOR_NOISE_BUFFER)
  }

  if (sentinelMsg.includes('冷空气') || sentinelMsg.includes('降温')) {
    ironTop -= config.id === 'ZBAA' ? 1.5 : 1.0
  }

  ironTop = Math.max(ironTop, ironBottom)

  return { ironBottom, ironTop }
}

// ===============================
// 哨兵站分析
// ===============================

export function analyzeSentinelStations(
  stationId: string,
  observations: Map<string, MetarObservation>
): { status: string | null; message: string } {
  const main = observations.get(stationId)?.temp || 0
  const defensive = STATION_CONFIGS[stationId]?.defensiveStations || []

  const temps = defensive.map((id) => ({
    id,
    temp: observations.get(id)?.temp || 0,
  }))

  if (temps.some((t) => t.temp === 0)) {
    return { status: null, message: '哨兵站数据不全' }
  }

  if (stationId === 'ZUUU') {
    const zumx = temps.find((t) => t.id === 'ZUMX')?.temp || 0
    const zuck = temps.find((t) => t.id === 'ZUCK')?.temp || 0
    const zutf = temps.find((t) => t.id === 'ZUTF')?.temp || 0

    const nsGrad = zumx - zuck

    if (nsGrad > 3) {
      return {
        status: 'warning',
        message: `西北暖东南冷，可能有冷空气侵入 (梯度:${nsGrad.toFixed(1)}°C)`,
      }
    }
    if (main > Math.max(zumx, zuck, zutf)) {
      return { status: 'good', message: 'ZUUU温度最高，盆地中心聚热' }
    }
  } else if (stationId === 'ZBAA') {
    const zbtk = temps.find((t) => t.id === 'ZBTK')?.temp || 0
    const zbsj = temps.find((t) => t.id === 'ZBSJ')?.temp || 0
    const zbtj = temps.find((t) => t.id === 'ZBTJ')?.temp || 0

    const northGrad = zbtk - main
    const southGrad = zbsj - main
    const eastGrad = zbtj - main

    if (northGrad < -3) {
      return {
        status: 'warning',
        message: `张家口显著偏冷(${zbtk.toFixed(1)}°C)，蒙古冷空气南下风险`,
      }
    }
    if (southGrad > 3) {
      return {
        status: 'warning',
        message: `石家庄显著偏暖(${zbsj.toFixed(1)}°C)，暖气团北上`,
      }
    }
    if (eastGrad < -2) {
      return {
        status: 'warning',
        message: `天津偏冷(${zbtj.toFixed(1)}°C)，渤海冷海风倒灌`,
      }
    }
    if (main > Math.max(zbtk, zbsj, zbtj)) {
      return { status: 'good', message: '北京温度最高，城市热岛效应显著' }
    }
  }

  return { status: 'neutral', message: '温度分布均匀，无明显气流信号' }
}

// ===============================
// 三阶风控引擎
// ===============================

export function assessRisk(
  stationId: string,
  safetyMargin: number,
  observations: Map<string, MetarObservation>,
  ecmwfBias: number,
  dataStale: boolean,
  defensiveStations: string[]
): { level: RiskLevel; message: string } {
  const mainObs = observations.get(stationId)
  const wx = mainObs?.wxString || ''
  const clouds = mainObs?.clouds || []

  if (wx.includes('TS')) {
    return { level: 'RED', message: '雷暴触发，升温中断' }
  }

  if (clouds.some((c) => c.cover === 'OVC') || wx.includes('FG')) {
    return {
      level: 'RED',
      message: '天空完全被阴云封锁 (OVC)，短波辐射动能归零',
    }
  }

  if (dataStale) {
    return { level: 'RED', message: 'METAR数据超过45分钟未更新，模型失效' }
  }

  if (Math.abs(ecmwfBias) > 3) {
    return {
      level: 'RED',
      message: `ECMWF模型残差过大 (${ecmwfBias >= 0 ? '+' : ''}${ecmwfBias.toFixed(1)}°C)，数值预报不可信`,
    }
  }

  if (safetyMargin < 0.15) {
    return {
      level: 'RED',
      message: `安全边际极薄(${safetyMargin.toFixed(2)}°C)，盘口跳档风险不可控`,
    }
  }

  for (const sid of defensiveStations) {
    const obs = observations.get(sid)
    if (obs?.wxString?.includes('TS') || obs?.wxString?.includes('VCTS')) {
      return { level: 'YELLOW', message: `外围哨兵 ${sid} 侦测到雷暴活动` }
    }
  }

  if (clouds.some((c) => c.cover === 'BKN')) {
    return {
      level: 'YELLOW',
      message: '本地侦测到较多云层遮挡 (BKN)，升温效率衰减中',
    }
  }

  if (safetyMargin < 0.35) {
    return {
      level: 'YELLOW',
      message: `安全边际收窄(${safetyMargin.toFixed(2)}°C)，容错率降低，建议减仓`,
    }
  }

  if (Math.abs(ecmwfBias) > 1.5) {
    return {
      level: 'YELLOW',
      message: `ECMWF模型存在偏差 (${ecmwfBias >= 0 ? '+' : ''}${ecmwfBias.toFixed(1)}°C)，谨慎参考`,
    }
  }

  return {
    level: 'GREEN',
    message: '物理环境干净，安全边际充足，动能稳健',
  }
}

// ===============================
// 主分析函数
// ===============================

export async function analyzeWeather(
  config: WeatherStationConfig
): Promise<WeatherAnalysisResult | null> {
  const now = new Date()
  const currentHour = now.getHours() + now.getMinutes() / 60

  const ecmwfForecast = await getOpenMeteoForecast(config.lat, config.lon)

  const metarResult = await fetchMetarData(config.id, config.defensiveStations)
  if (!metarResult) {
    console.error('[WeatherAnalysis] 无法获取 METAR 数据')
    return null
  }

  const { records, observations, history, fallbackUsed, fallbackSource, fallbackTemp, fallbackTime } = metarResult

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const todayRecords = records.filter((r) => r.time >= today)

  if (todayRecords.length === 0) {
    console.error('[WeatherAnalysis] 今日无数据')
    return null
  }

  // records 是按时间倒序排列的，所以 todayRecords[0] 是最新记录
  const latest = todayRecords[0]
  const actualMax = Math.max(...todayRecords.map((r) => r.tempC))

  // WU 预言机：取分钟 >= 45 的记录的最大温度，如果没有则取所有记录的最大温度
  const wuRecords = todayRecords.filter((r) => r.minute >= 45)
  const wuMax = wuRecords.length > 0
    ? Math.max(...wuRecords.map((r) => r.tempC))
    : Math.max(...todayRecords.map((r) => r.tempC))

  // 计算数据时效 - 使用主站数据时间
  const dataAgeMinutes = (now.getTime() - latest.time.getTime()) / (1000 * 60)
  const dataStale = dataAgeMinutes > 45

  // 区分显示用温度和计算用温度
  // displayLatestTemp: 用于前端显示（备用数据温度）
  // calcLatestTemp: 用于计算（主站METAR温度）
  const displayLatestTemp = fallbackUsed && fallbackTemp !== undefined ? fallbackTemp : latest.tempC
  const displayLatestTime = fallbackUsed && fallbackTime !== undefined ? fallbackTime : latest.time
  const calcLatestTemp = latest.tempC  // 始终使用主站温度进行计算

  let ecmwfBias = 0
  let ecmwfBaseline: number | null = null
  let ecmwfMax: number | null = null
  let ecmwfMaxTime: Date | null = null

  if (ecmwfForecast.length > 0) {
    const todayForecast = ecmwfForecast.filter(
      (f) => f.time.toDateString() === today.toDateString()
    )

    if (todayForecast.length > 0) {
      // 使用主站最新时间查找最接近的 ECMWF 数据
      const closest = todayForecast.reduce((prev, curr) =>
        Math.abs(curr.time.getTime() - latest.time.getTime()) <
          Math.abs(prev.time.getTime() - latest.time.getTime())
          ? curr
          : prev
      )

      ecmwfBaseline = closest.temperature
      if (!Number.isNaN(ecmwfBaseline)) {
        // 使用主站温度计算残差（保持与Python一致）
        ecmwfBias = calcLatestTemp - ecmwfBaseline
      }

      const maxForecast = todayForecast.reduce((prev, curr) =>
        curr.temperature > prev.temperature ? curr : prev
      )
      ecmwfMax = maxForecast.temperature
      ecmwfMaxTime = maxForecast.time
    }
  }

  // 使用主站最新时间计算太阳高度角
  const solarAltitude = calculateSolarPosition(config.lat, config.lon, latest.time)
  const { message: sentinelMessage } = analyzeSentinelStations(
    config.id,
    observations
  )
  const { ironBottom, ironTop } = calculateIronBounds(
    todayRecords,
    wuMax,
    solarAltitude,
    config,
    sentinelMessage,
    calcLatestTemp
  )

  let predictedMax: number
  let triggerLock = false

  if (ecmwfMax !== null && !Number.isNaN(ecmwfMax)) {
    const adjustment = ecmwfBias * 0.75
    predictedMax = ecmwfMax + adjustment

    if (predictedMax < wuMax) {
      predictedMax = wuMax
      triggerLock = true
    }
  } else {
    predictedMax = wuMax
    triggerLock = true
  }

  const settlementCenter = Math.floor(predictedMax + 0.5)
  const [bracketLow, bracketHigh] = getUniversalBracket(settlementCenter)
  const safetyMargin = calculateSafetyMargin(predictedMax, bracketLow, bracketHigh)

  const { level: riskLevel, message: riskMessage } = assessRisk(
    config.id,
    safetyMargin,
    observations,
    ecmwfBias,
    dataStale,
    config.defensiveStations
  )

  let tradingStatus: TradingStatus
  let tradingInstruction: string

  const isGolden = currentHour >= 13 && currentHour < 16.5

  if (riskLevel === 'RED') {
    tradingStatus = 'VETO'
    tradingInstruction = '立即市价平仓 / 绝对禁止开仓'
  } else if (triggerLock) {
    tradingStatus = 'LOCKED'
    tradingInstruction = '等待结算 (理论极值被 WU 极值击穿)'
  } else if (!isGolden) {
    tradingStatus = 'OBSERVATION'
    tradingInstruction = '维持空仓'
  } else if (riskLevel === 'YELLOW') {
    tradingStatus = 'WARNING'
    tradingInstruction = '停止开仓 / 持仓防守 / 向上移动止损'
  } else {
    tradingStatus = 'CLEAR'
    tradingInstruction = '允许重仓狙击 (STRONG BUY)'
  }

  const result: WeatherAnalysisResult = {
    stationId: config.id,
    latestTemp: displayLatestTemp,
    latestTime: displayLatestTime,
    actualMax,
    wuMax,

    ecmwfBaseline,
    ecmwfMax,
    ecmwfMaxTime,
    ecmwfBias,

    ironBottom,
    ironTop,
    predictedMax,

    settlementCenter,
    bracketLow,
    bracketHigh,
    safetyMargin,

    riskLevel,
    riskMessage,
    tradingStatus,
    tradingInstruction,

    solarAltitude,
    sentinelMessage,
    dataStale,
    dataAgeMinutes,
    fallbackUsed,
    fallbackSource,

    recentMetars: history
      .sort((a, b) => b.time.getTime() - a.time.getTime())
      .slice(0, 4),
    stationReadings: [config.id, ...config.defensiveStations].map((icao) => {
      const obs = observations.get(icao)
      return {
        icao,
        temp: obs?.temp ?? 0,
        source: obs?.rawOb ? 'METAR' : '未知',
      }
    }),
  }

  return result
}

// ===============================
// 便捷函数
// ===============================

export async function analyzeChengdu(): Promise<WeatherAnalysisResult | null> {
  return analyzeWeather(STATION_CONFIGS.ZUUU)
}

export async function analyzeBeijing(): Promise<WeatherAnalysisResult | null> {
  return analyzeWeather(STATION_CONFIGS.ZBAA)
}
