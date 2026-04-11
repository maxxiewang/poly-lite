import type {
  BeijingWeatherResponse,
  ChengduWeatherResponse,
  MadridWeatherResponse,
  MunichWeatherResponse,
  TorontoWeatherResponse,
} from './types'

export function formatLocalTime(timezone: string): string {
  try {
    const now = new Date()
    return now.toLocaleTimeString('zh-CN', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
  } catch {
    return '--:--:--'
  }
}

export function formatTimeOnly(isoString: string | null | undefined): string {
  if (!isoString) return '--'
  try {
    const match = isoString.match(/T(\d{2}):(\d{2})(?::\d{2})?/)
    if (match) return `${match[1]}:${match[2]}`
    const value = new Date(isoString)
    if (Number.isNaN(value.getTime())) return '--'
    return value.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  } catch {
    return '--'
  }
}

export function formatTimeOnlyInZone(isoString: string | null | undefined, timeZone: string): string {
  if (!isoString) return '--'
  try {
    const value = new Date(isoString)
    if (Number.isNaN(value.getTime())) return formatTimeOnly(isoString)
    return value.toLocaleTimeString('zh-CN', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  } catch {
    return formatTimeOnly(isoString)
  }
}

export function formatLocalDate(timezone: string): string {
  try {
    const now = new Date()
    return now.toLocaleDateString('zh-CN', {
      timeZone: timezone,
      month: 'short',
      day: 'numeric',
      weekday: 'short',
    })
  } catch {
    return '--'
  }
}

export function formatObservedTime(localIso: string | null | undefined): string {
  if (!localIso) return '--'
  const match = localIso.match(/T(\d{2}):(\d{2})(?::(\d{2}))?/)
  if (!match) return '--'
  return `${match[1]}:${match[2]}`
}

export function cloudCodeLabel(code: number | null | undefined) {
  if (code === 3) return 'OVC'
  if (code === 2) return 'BKN'
  if (code === 1) return 'SCT'
  if (code === 0) return 'SKC'
  return '--'
}

export function getFormattedDateForUrl(): string {
  const now = new Date()
  const months = [
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
  ]
  return `${months[now.getMonth()]}-${now.getDate()}-${now.getFullYear()}`
}

export function chainToneClass(chainBias: 'supportive' | 'mixed' | 'disruptive' | 'insufficient_data') {
  if (chainBias === 'supportive') return 'bg-emerald-50 border-emerald-100 text-emerald-700'
  if (chainBias === 'disruptive') return 'bg-rose-50 border-rose-100 text-rose-700'
  if (chainBias === 'insufficient_data') return 'bg-gray-50 border-gray-200 text-gray-700'
  return 'bg-amber-50 border-amber-100 text-amber-700'
}

export function tradingBiasZh(
  value: 'bullish' | 'cautious bullish' | 'neutral' | 'cautious bearish' | 'bearish',
) {
  if (value === 'bullish') return '偏多'
  if (value === 'cautious bullish') return '谨慎偏多'
  if (value === 'neutral') return '中性观望'
  if (value === 'cautious bearish') return '谨慎偏空'
  return '偏空'
}

export function chainBiasZh(value: 'supportive' | 'mixed' | 'disruptive' | 'insufficient_data') {
  if (value === 'supportive') return '链路支持延续'
  if (value === 'mixed') return '多空信号混合'
  if (value === 'disruptive') return '链路正在受破坏'
  return '数据不足'
}

export function directionToneClass(direction: 'watch-upside' | 'base-migration' | 'near-exhaustion') {
  if (direction === 'watch-upside') return 'bg-emerald-50 border-emerald-100 text-emerald-700'
  if (direction === 'near-exhaustion') return 'bg-rose-50 border-rose-100 text-rose-700'
  return 'bg-sky-50 border-sky-100 text-sky-700'
}

export function chengduDirectionLabel(direction: 'watch-upside' | 'base-migration' | 'near-exhaustion') {
  if (direction === 'watch-upside') return '仍有上冲空间'
  if (direction === 'near-exhaustion') return '接近见顶'
  return '继续观察'
}

export function chengduConfidenceLabel(confidence: 'low' | 'medium' | 'high') {
  if (confidence === 'high') return '高'
  if (confidence === 'low') return '低'
  return '中'
}

export function chengduWindowLabel(windowStatus: 'pre_window' | 'optimal' | 'degraded' | 'expired') {
  if (windowStatus === 'pre_window') return '预热时段'
  if (windowStatus === 'optimal') return '主升温窗口'
  if (windowStatus === 'degraded') return '后段窗口'
  return '窗口结束'
}

export function chengduPeakTimingLabel(label: string | null | undefined) {
  if (label === 'peak_likely_passed') return '峰值大概率已过'
  if (label === 'near_peak') return '接近峰值'
  if (label === 'late_rising_window') return '仍在午后升温后段'
  if (label === 'still_rising_window') return '仍有较完整升温窗口'
  return '暂无明确判断'
}

export function describeMunichPeakTimingLabel(label: string | null | undefined) {
  if (label === 'peak_likely_passed') return '多数模型认为峰值大概率已过'
  if (label === 'near_peak') return '多数模型认为已接近峰值'
  if (label === 'late_rising_window') return '多数模型认为仍在升温后段'
  if (label === 'still_rising_window') return '多数模型认为仍有明显升温窗口'
  return '模型峰值时段暂不明确'
}

export function buildReadableSummary(data: NonNullable<ChengduWeatherResponse['data']>) {
  const { chainAnalysis, projection, model } = data

  let headline = '当前判断：成都升温链偏中性，先继续观察。'
  if (projection.directionLabel === 'near-exhaustion') {
    headline = '当前判断：成都更像接近见顶，后续继续冲高空间有限。'
  } else if (projection.directionLabel === 'watch-upside') {
    headline = '当前判断：成都升温链仍有延续条件，未来 1 到 3 小时还有继续冲高机会。'
  } else if (chainAnalysis.chainBias === 'disruptive') {
    headline = '当前判断：成都升温链正在转弱，后续继续上冲空间有限。'
  }

  let targetLine = `温度目标：当前已实现高点 ${projection.currentMaxSoFarC ?? '--'}°C，保守目标 ${
    projection.projectedTargetTempLowC ?? '--'
  }°C，乐观目标 ${projection.projectedTargetTempHighC ?? '--'}°C。`
  if (
    projection.projectedTargetBucketLow !== null &&
    projection.projectedTargetBucketHigh !== null
  ) {
    targetLine += ` 对应结算桶大致看 ${projection.projectedTargetBucketLow}°C 到 ${projection.projectedTargetBucketHigh}°C。`
  }

  const modelLine = model
    ? `${model.modelLabel} 认为峰值大约在 ${formatTimeOnly(model.modelPeakTime)}，距离现在约 ${
        model.timeToModelPeak ?? '--'
      } 小时，模型剩余升温空间约 ${model.remainingModelWarming ?? '--'}°C。`
    : '模型峰值时间：当前还没有拿到清晰的模型峰值窗口。'

  return { headline, targetLine, modelLine }
}

export function buildBeijingReadableSummary(data: NonNullable<BeijingWeatherResponse['data']>) {
  const { oracle, signalSummary } = data
  const station = oracle.facts.stationState
  const projection = signalSummary.peak_window_projection
  const mountain = oracle.facts.neighborStates.mountainState
  const primary = oracle.facts.neighborStates.primaryUpwindState

  let headline = '当前判断：北京链路偏中性，先观察 ZBAA 是否还能继续抬温。'
  if (oracle.citySpecificAnalysis.chainBias === 'supportive') {
    headline = '当前判断：北京干热山前混合链仍有延续条件，ZBAA 还有继续刷新高点的机会。'
  } else if (oracle.citySpecificAnalysis.chainBias === 'disruptive') {
    headline = '当前判断：北京白天升温链正在转弱，ZBAA 后续刷新高点空间有限。'
  }

  let targetLine = `温度目标：当前已实现高点 ${projection.current_max_so_far_c ?? '--'}°C，基础目标 ${
    projection.projected_target_temp_low_c ?? '--'
  }°C，上沿目标 ${projection.projected_target_temp_high_c ?? '--'}°C。`
  if (projection.projected_target_bucket_low !== null && projection.projected_target_bucket_high !== null) {
    targetLine += ` 对应结算桶大致看 ${projection.projected_target_bucket_low}°C 到 ${projection.projected_target_bucket_high}°C。`
  }

  const modelLine = oracle.facts.modelState
    ? `多模型认为峰值大约在 ${formatTimeOnlyInZone(
        oracle.facts.modelState.model_peak_time,
        'Asia/Shanghai',
      )}，距现在约 ${oracle.facts.modelState.time_to_model_peak ?? '--'} 小时，模型剩余升温空间约 ${
        oracle.facts.modelState.remaining_model_warming ?? '--'
      }°C。`
    : '当前没有拿到可用的多模型峰值窗口。'

  const contextLine = `ZBAA 最近 1 小时升温 ${station.warming_rate_1h ?? '--'}°C，山前站组相对城区温差 ${
    mountain.temp_delta_mean_vs_city ?? '--'
  }°C，主上风向站组近 1 小时趋势 ${primary.temp_trend_60m_mean ?? '--'}°C。`

  return { headline, targetLine, modelLine, contextLine }
}

export function buildMunichReadableSummary(data: NonNullable<MunichWeatherResponse['data']>) {
  const { oracle, signalSummary } = data
  const projection = signalSummary.peak_window_projection

  let headline = '当前判断：Munich 升温链偏中性，先继续观察。'
  if (oracle.citySpecificAnalysis.chainBias === 'supportive') {
    headline = '当前判断：Munich 升温链仍偏延续，平原混合和阿尔卑斯边缘背景仍有支撑。'
  } else if (oracle.citySpecificAnalysis.chainBias === 'disruptive') {
    headline = '当前判断：Munich 升温链更像接近尾声，后续继续刷新高点的空间有限。'
  } else if (oracle.citySpecificAnalysis.chainBias === 'insufficient_data') {
    headline = '当前判断：Munich 当前数据不足，暂不适合做高置信度升温链判断。'
  }

  const targetLine = `温度目标：当前温度 ${projection.current_temp_c ?? '--'}°C，当前已实现高点 ${
    projection.current_max_so_far_c ?? '--'
  }°C，基础目标桶 ${projection.projected_target_bucket_low ?? '--'}°C，上行目标桶 ${
    projection.projected_target_bucket_high ?? '--'
  }°C。`
  const modelLine = oracle.facts.modelState
    ? `模型峰值时间：${formatTimeOnly(oracle.facts.modelState.model_peak_time)}，距现在约 ${
        oracle.facts.modelState.time_to_model_peak ?? '--'
      } 小时，模型剩余升温空间约 ${oracle.facts.modelState.remaining_model_warming ?? '--'}°C。`
    : '模型峰值时间：当前没有拿到可用的多模型峰值窗口。'
  const contextLine = `分析窗口：${oracle.analysisContext.window_status}，EDDM 最近 1 小时升温 ${
    oracle.facts.stationState.warming_rate_1h ?? '--'
  }°C，当前温露差 ${oracle.facts.stationState.spread_now ?? '--'}°C。`

  return { headline, targetLine, modelLine, contextLine }
}

export function buildMadridReadableSummary(data: NonNullable<MadridWeatherResponse['data']>) {
  const { oracle, signalSummary } = data
  const station = oracle.facts.stationState
  const primary = oracle.facts.neighborStates.primaryUpwindState
  const mountain = oracle.facts.neighborStates.mountainState
  const projection = signalSummary.peak_window_projection

  let headline = '当前判断：Madrid 升温链偏中性，先观察 LEMD 是否还有继续冲高空间。'
  if (oracle.citySpecificAnalysis.chainBias === 'supportive') {
    headline = '当前判断：Madrid 升温链仍偏延续，上风向暖输送和城区混合仍有支撑。'
  } else if (oracle.citySpecificAnalysis.chainBias === 'disruptive') {
    headline = '当前判断：Madrid 升温链更接近转弱，山区扰动或上风向降温会限制后续冲高。'
  } else if (oracle.citySpecificAnalysis.chainBias === 'insufficient_data') {
    headline = '当前判断：Madrid 当前数据不足，不适合给出高置信度升温链结论。'
  }

  const targetLine = `温度目标：当前温度 ${projection.current_temp_c ?? '--'}°C，当前已实现高点 ${
    projection.current_max_so_far_c ?? '--'
  }°C，基础目标桶 ${projection.projected_target_bucket_low ?? '--'}°C，上沿目标桶 ${
    projection.projected_target_bucket_high ?? '--'
  }°C。`
  const modelLine = oracle.facts.modelState
    ? `${oracle.facts.modelState.model_label} 认为峰值大约在 ${formatTimeOnlyInZone(
        oracle.facts.modelState.model_peak_time,
        'Europe/Madrid',
      )}，距现在约 ${oracle.facts.modelState.time_to_model_peak ?? '--'} 小时，模型剩余升温空间约 ${
        oracle.facts.modelState.remaining_model_warming ?? '--'
      }°C。`
    : '模型峰值窗口：当前没有拿到可用的短临模型峰值判断。'
  const contextLine = `LEMD 最近 1 小时升温 ${station.warming_rate_1h ?? '--'}°C，主上风向站组近 1 小时趋势 ${
    primary.temp_trend_60m_mean ?? '--'
  }°C，山区站组相对城区温差 ${mountain.temp_delta_mean_vs_city ?? '--'}°C。`

  return { headline, targetLine, modelLine, contextLine }
}

export function buildTorontoReadableSummary(data: NonNullable<TorontoWeatherResponse['data']>) {
  const { oracle, signalSummary } = data
  const projection = signalSummary.peak_window_projection
  const lake = oracle.facts.neighborStates.lakeBreezeSignalState

  let headline = 'Current read: Toronto is neutral for now, keep watching CYYZ versus the lake-breeze setup.'
  if (oracle.citySpecificAnalysis.chainBias === 'supportive') {
    headline =
      'Current read: Toronto still leans supportive, and CYYZ has not been cleanly cut off from inland heating yet.'
  } else if (oracle.citySpecificAnalysis.chainBias === 'disruptive') {
    headline = 'Current read: Toronto leans disruptive, and lake-modified air may be limiting further upside at CYYZ.'
  } else if (oracle.citySpecificAnalysis.chainBias === 'insufficient_data') {
    headline = 'Current read: Toronto data is not sufficient for a high-confidence intraday warming-chain call.'
  }

  const targetLine = `Temperature target: current ${projection.current_temp_c ?? '--'}°C, current high ${
    projection.current_max_so_far_c ?? '--'
  }°C, base bucket ${projection.projected_target_bucket_low ?? '--'}°C, upside bucket ${
    projection.projected_target_bucket_high ?? '--'
  }°C.`
  const modelLine = oracle.facts.modelState
    ? `Model peak time: ${formatTimeOnly(oracle.facts.modelState.model_peak_time)}, about ${
        oracle.facts.modelState.time_to_model_peak ?? '--'
      }h away, remaining model warming ${oracle.facts.modelState.remaining_model_warming ?? '--'}°C.`
    : 'Model peak time: no usable multi-model peak window is available right now.'
  const contextLine = `Analysis window: ${oracle.analysisContext.window_status}. CYYZ 1h warming ${
    oracle.facts.stationState.warming_rate_1h ?? '--'
  }°C, spread ${oracle.facts.stationState.spread_now ?? '--'}°C, lake-breeze signal ${lake.signal} (${lake.score}).`

  return { headline, targetLine, modelLine, contextLine }
}

export function buildTorontoObservationSummary(data: NonNullable<TorontoWeatherResponse['data']>) {
  const sources = data.oracle.diagnostics.observationSources
  const keyEccc = sources.activeEcccStations
    .filter((station) => ['XTO', 'WWB', 'OKN', 'TUX'].includes(station.stationId))
    .map((station) => station.stationId)
  const ecccLine = sources.activeEcccStations
    .slice(0, 8)
    .map((station) => `${station.stationId}/${station.ecccCode.toUpperCase()}`)
    .join(', ')
  const metarLine = sources.activeMetarStations.map((station) => station.stationId).join(', ')

  return {
    headline: `Observation mix: ${sources.activeEcccStations.length} ECCC stations plus ${sources.activeMetarStations.length} METAR anchors are active.`,
    detail: `Key lake-breeze and inland checks now include ${
      keyEccc.length ? keyEccc.join(', ') : 'XTO, WWB, OKN, TUX'
    } around CYYZ.`,
    ecccLine,
    metarLine,
  }
}

export function buildTorontoReadableSummaryZh(data: NonNullable<TorontoWeatherResponse['data']>) {
  const { oracle, signalSummary } = data
  const projection = signalSummary.peak_window_projection
  const lake = oracle.facts.neighborStates.lakeBreezeSignalState

  let headline = '当前判断：多伦多升温链暂时偏中性，先继续观察 CYYZ 与湖风切入的拉扯。'
  if (oracle.citySpecificAnalysis.chainBias === 'supportive') {
    headline = '当前判断：多伦多升温链仍偏延续，CYYZ 还没有被湖风彻底切离内陆升温背景。'
  } else if (oracle.citySpecificAnalysis.chainBias === 'disruptive') {
    headline = '当前判断：多伦多升温链偏向受阻，湖修饰空气可能正在压制 CYYZ 后续上冲空间。'
  } else if (oracle.citySpecificAnalysis.chainBias === 'insufficient_data') {
    headline = '当前判断：多伦多当前数据不足，暂时不适合做高置信度的日内升温链判断。'
  }

  const targetLine = `温度目标：当前温度 ${projection.current_temp_c ?? '--'}°C，当前已实现高点 ${
    projection.current_max_so_far_c ?? '--'
  }°C，基础目标桶 ${projection.projected_target_bucket_low ?? '--'}°C，上行目标桶 ${
    projection.projected_target_bucket_high ?? '--'
  }°C。`
  const modelLine = oracle.facts.modelState
    ? `模型峰值时间：${formatTimeOnly(oracle.facts.modelState.model_peak_time)}，距现在约 ${
        oracle.facts.modelState.time_to_model_peak ?? '--'
      } 小时，模型剩余升温空间约 ${oracle.facts.modelState.remaining_model_warming ?? '--'}°C。`
    : '模型峰值时间：当前没有拿到可用的多模型峰值窗口。'
  const contextLine = `分析窗口：${oracle.analysisContext.window_status}。CYYZ 最近 1 小时升温 ${
    oracle.facts.stationState.warming_rate_1h ?? '--'
  }°C，温露差 ${oracle.facts.stationState.spread_now ?? '--'}°C，湖风信号 ${lake.signal}（${lake.score}）。`

  return { headline, targetLine, modelLine, contextLine }
}

export function buildTorontoObservationSummaryZh(data: NonNullable<TorontoWeatherResponse['data']>) {
  const sources = data.oracle.diagnostics.observationSources
  const keyEccc = sources.activeEcccStations
    .filter((station) => ['XTO', 'WWB', 'OKN', 'TUX'].includes(station.stationId))
    .map((station) => station.stationId)
  const ecccLine = sources.activeEcccStations
    .slice(0, 8)
    .map((station) => `${station.stationId}/${station.ecccCode.toUpperCase()}`)
    .join(', ')
  const metarLine = sources.activeMetarStations.map((station) => station.stationId).join(', ')

  return {
    headline: `观测源组合：当前启用了 ${sources.activeEcccStations.length} 个 ECCC 站点和 ${sources.activeMetarStations.length} 个 METAR 锚点。`,
    detail: `这一轮重点参与湖风与内陆链判断的关键站包括 ${
      keyEccc.length ? keyEccc.join(', ') : 'XTO, WWB, OKN, TUX'
    }。`,
    ecccLine,
    metarLine,
  }
}
