export const MADRID_CITY_KEY = 'madrid'
export const MADRID_CITY_NAME = 'Madrid'
export const MADRID_STATION_ID = 'LEMD'
export const MADRID_STATION_NAME = 'Madrid Barajas'
export const MADRID_TIMEZONE = 'Europe/Madrid'

export type MadridWindowStatus = 'pre_window' | 'optimal' | 'degraded' | 'expired'
export type MadridChainBias = 'supportive' | 'mixed' | 'disruptive' | 'insufficient_data'

export interface MadridStationState {
  obs_time: string
  temp_now: number | null
  dewpoint_now: number | null
  spread_now: number | null
  temp_change_30m: number | null
  temp_change_60m: number | null
  temp_change_120m: number | null
  warming_rate_1h: number | null
  warming_rate_2h: number | null
  warming_acceleration: number | null
  dewpoint_change_60m: number | null
  spread_change_60m: number | null
  wind_dir_now: number | null
  wind_speed_now: number | null
  wind_dir_change_60m: number | null
  wind_speed_change_60m: number | null
  cloud_code_now: number | null
  cloud_code_change_60m: number | null
  current_max_so_far: number | null
  distance_above_morning_base: number | null
  wx_now: string | null
}

export interface MadridNeighborGroupState {
  station_ids: string[]
  station_count: number
  temp_mean: number | null
  temp_min: number | null
  temp_max: number | null
  temp_delta_mean_vs_city: number | null
  dewpoint_mean: number | null
  dewpoint_delta_mean_vs_city: number | null
  spread_mean: number | null
  spread_delta_mean_vs_city: number | null
  temp_trend_60m_mean: number | null
  temp_trend_60m_min: number | null
  temp_trend_60m_max: number | null
  wind_alignment_mean: number | null
  cloud_code_mean: number | null
  cloud_code_max: number | null
  wx_codes_present: string[]
}

export interface MadridNeighborStationSnapshot {
  station_id: string
  name: string
  zone: string
  distance_km: number
  bearing_from_city: number
  temp_now: number | null
  dewpoint_now: number | null
  spread_now: number | null
  temp_trend_60m: number | null
  wind_dir_now: number | null
  wind_spd_now: number | null
  cloud_code_now: number | null
  wx_now: string | null
}

export interface MadridNeighborSelectionMeta {
  city_wind_dir_now: number | null
  inflow_bearing: number | null
  primary_candidates: Array<{
    station_id: string
    bearing_from_city: number
    distance_km: number
    angle_from_inflow: number | null
    zone: string
    priority: number
  }>
  secondary_candidates: Array<{
    station_id: string
    bearing_from_city: number
    distance_km: number
    angle_from_inflow: number | null
    zone: string
    priority: number
  }>
}

export interface MadridNeighborStates {
  selectionMeta: MadridNeighborSelectionMeta
  coreNeighborState: MadridNeighborGroupState
  primaryUpwindState: MadridNeighborGroupState
  secondaryUpwindState: MadridNeighborGroupState
  mountainState: MadridNeighborGroupState
  primaryUpwindStations: MadridNeighborStationSnapshot[]
  secondaryUpwindStations: MadridNeighborStationSnapshot[]
  mountainStations: MadridNeighborStationSnapshot[]
}

export interface MadridModelState {
  model_key: string
  model_label: string
  model_provider: string
  model_reference_time: string | null
  model_data_age_hours: number | null
  model_temp_now: number | null
  model_dewpoint_now: number | null
  model_wind_speed_now: number | null
  model_wind_dir_now: number | null
  model_cloud_now: number | null
  model_radiation_now: number | null
  model_temp_plus1h: number | null
  model_temp_plus2h: number | null
  model_temp_plus3h: number | null
  model_cloud_plus1h: number | null
  model_radiation_plus1h: number | null
  model_wind_dir_plus1h: number | null
  model_wind_speed_plus1h: number | null
  model_temp_trend_1h: number | null
  model_temp_trend_2h: number | null
  model_cloud_change_1h: number | null
  model_radiation_change_1h: number | null
  model_wind_shift_risk: number | null
  model_wind_speed_change_1h: number | null
  model_peak_time: string | null
  time_to_model_peak: number | null
  remaining_model_warming: number | null
  model_peak_window_start?: string | null
  model_peak_window_end?: string | null
  model_consensus_score?: number | null
  peak_timing_label?: string | null
  peak_window_span_hours?: number | null
  ensemble_members?: MadridModelEnsembleMember[]
}

export interface MadridModelEnsembleMember {
  model_key: string
  model_label: string
  model_provider: string
  model_reference_time: string | null
  model_peak_time: string | null
  time_to_model_peak: number | null
  remaining_model_warming: number | null
  model_temp_trend_1h: number | null
  model_temp_trend_2h: number | null
}

export interface MadridModelObservationAlignment {
  temp_model_minus_obs: number | null
  dewpoint_model_minus_obs: number | null
  wind_dir_model_vs_obs_diff: number | null
  wind_speed_model_minus_obs: number | null
  cloud_model_minus_obs: number | null
}

export interface MadridFacts {
  stationState: MadridStationState
  neighborStates: MadridNeighborStates
  modelState: MadridModelState | null
  modelEnsembleMembers: MadridModelEnsembleMember[]
  modelObservationAlignment: MadridModelObservationAlignment | null
}

export interface MadridAnalysisContext {
  local_time: string
  window_status: MadridWindowStatus
  analysis_mode: 'early_day' | 'daytime_heating' | 'late_day'
  degrade_after_hour: number
  stop_after_hour: number
  hours_to_model_peak: number | null
  model_peak_timing_label: string | null
  model_peak_window_start: string | null
  model_peak_window_end: string | null
  model_consensus_score: number | null
  note: string
  anchor_station: string
}

export interface MadridDataSufficiency {
  anchor_ok: boolean
  neighbor_count_ok: boolean
  core_neighbor_ok: boolean
  model_ok: boolean
  time_window_ok: boolean
  mountain_watch_ok: boolean
  analysis_allowed: boolean
  active_neighbor_count: number
  active_core_neighbor_count: number
  active_mountain_count: number
  hard_block_codes: string[]
  soft_block_codes: string[]
  status_codes: string[]
  hard_block_reasons: string[]
  soft_block_reasons: string[]
  blocking_reasons: string[]
}

export interface MadridCitySpecificAnalysis {
  cityType: string
  diagnosticLabel: string
  chainBias: MadridChainBias
  supportiveSignals: string[]
  disruptiveSignals: string[]
  keyMetrics: Record<string, string | number | boolean | null | string[]>
  summary: string
}

export interface MadridOracleResult {
  cityKey: string
  cityName: string
  stationId: string
  observationNetwork: string
  latestTime: string
  analysisContext: MadridAnalysisContext
  dataSufficiency: MadridDataSufficiency
  facts: MadridFacts
  citySpecificAnalysis: MadridCitySpecificAnalysis
}

export interface MadridWeatherScores {
  continuation_score: number
  exhaustion_score: number
  net_edge_score: number
  model_trust_score: number
}

export interface MadridPeakProjection {
  current_temp_c: number
  current_max_so_far_c: number
  projected_additional_warming_low_c: number
  projected_additional_warming_high_c: number
  projected_target_bucket_low: number
  projected_target_bucket_high: number
  current_settlement_bucket_floor: number
  peak_anchor_time: string | null
  hours_to_peak_anchor: number | null
  peak_window_start: string | null
  peak_window_end: string | null
  peak_timing_label: string | null
  model_consensus_score: number | null
  ensemble_members: MadridModelEnsembleMember[]
}

export interface MadridSignalSummary {
  weather_scores: MadridWeatherScores
  peak_window_projection: MadridPeakProjection
  thesis: string[]
  invalidations: string[]
}

export function clamp(value: number, low: number, high: number) {
  return Math.max(low, Math.min(high, value))
}

export function safeNum(value: unknown, defaultValue = 0) {
  if (value === null || value === undefined) return defaultValue
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : defaultValue
}

export function settlementRoundC(value: number) {
  return Math.round(value)
}

function getHourDecimalInMadrid(date: Date) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: MADRID_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const parts = formatter.formatToParts(date)
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0')
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0')
  return hour + minute / 60
}

export function computeMadridAnalysisContext(
  latestLocalTime: Date,
  modelState: MadridModelState | null,
): MadridAnalysisContext {
  const hourDecimal = getHourDecimalInMadrid(latestLocalTime)
  let windowStatus: MadridWindowStatus
  let analysisMode: MadridAnalysisContext['analysis_mode']
  let note: string

  if (hourDecimal >= 18) {
    windowStatus = 'expired'
    analysisMode = 'late_day'
    note = 'Madrid 日间升温主窗口已结束，后续继续刷高通常不再具备高置信。'
  } else if (hourDecimal >= 16.5) {
    windowStatus = 'degraded'
    analysisMode = 'late_day'
    note = 'Madrid 已进入午后尾段，继续冲高更多取决于链路是否仍完整。'
  } else if (hourDecimal >= 10) {
    windowStatus = 'optimal'
    analysisMode = 'daytime_heating'
    note = '当前处于 Madrid 日间升温链判断的主要窗口。'
  } else {
    windowStatus = 'pre_window'
    analysisMode = 'early_day'
    note = '当前尚偏早，Madrid 日间混合和区域输送尚未完全展开。'
  }

  return {
    local_time: latestLocalTime.toISOString(),
    window_status: windowStatus,
    analysis_mode: analysisMode,
    degrade_after_hour: 16.5,
    stop_after_hour: 18,
    hours_to_model_peak: modelState?.time_to_model_peak ?? null,
    model_peak_timing_label: modelState?.peak_timing_label ?? null,
    model_peak_window_start: modelState?.model_peak_window_start ?? null,
    model_peak_window_end: modelState?.model_peak_window_end ?? null,
    model_consensus_score: modelState?.model_consensus_score ?? null,
    note,
    anchor_station: MADRID_STATION_ID,
  }
}

export function computeMadridModelTrust(
  alignment: MadridModelObservationAlignment | null,
  modelState: MadridModelState | null,
) {
  if (!modelState) return 0.3
  let trust = 0.72
  const tempBias = Math.abs(safeNum(alignment?.temp_model_minus_obs, 0))
  const windBias = safeNum(alignment?.wind_dir_model_vs_obs_diff, 0)
  const cloudBias = Math.abs(safeNum(alignment?.cloud_model_minus_obs, 0))
  trust -= clamp(tempBias / 10, 0, 0.22)
  trust -= clamp(windBias / 180, 0, 0.12)
  trust -= clamp(cloudBias / 100, 0, 0.1)
  return clamp(trust, 0.3, 0.86)
}

export function computeMadridWeatherScores(oracle: MadridOracleResult): MadridWeatherScores {
  const context = oracle.analysisContext
  const suff = oracle.dataSufficiency
  const station = oracle.facts.stationState
  const neighbors = oracle.facts.neighborStates
  const model = oracle.facts.modelState
  const alignment = oracle.facts.modelObservationAlignment

  let continuation = 0
  let exhaustion = 0

  const warming1h = safeNum(station.warming_rate_1h)
  const warming2h = safeNum(station.warming_rate_2h)
  const accel = safeNum(station.warming_acceleration)
  const spreadNow = safeNum(station.spread_now)
  const spreadChange = safeNum(station.spread_change_60m)
  const dewpointChange = safeNum(station.dewpoint_change_60m)
  const cloudNow = safeNum(station.cloud_code_now)
  const cloudChange = safeNum(station.cloud_code_change_60m)
  const coreTrend = safeNum(neighbors.coreNeighborState.temp_trend_60m_mean)
  const primaryTrend = safeNum(neighbors.primaryUpwindState.temp_trend_60m_mean)
  const primaryDelta = safeNum(neighbors.primaryUpwindState.temp_delta_mean_vs_city)
  const mountainCloudMax = safeNum(neighbors.mountainState.cloud_code_max)
  const mountainWxActive = neighbors.mountainState.wx_codes_present.some((wx) => /TS|RA|SH|DZ/i.test(wx))
  const modelTrust = computeMadridModelTrust(alignment, model)
  const remainingModel = Math.max(0, safeNum(model?.remaining_model_warming))
  const timeToPeak = safeNum(model?.time_to_model_peak)

  if (warming1h > 0) continuation += clamp(warming1h / 3, 0, 1) * 0.3
  else exhaustion += clamp(Math.abs(warming1h) / 1.5, 0, 1) * 0.35

  if (warming2h > 0 && warming1h > 0) continuation += clamp(warming2h / 2, 0, 1) * 0.05
  else if (warming2h < 0 && warming1h <= 0) exhaustion += clamp(Math.abs(warming2h) / 1.5, 0, 1) * 0.06

  if (accel > 0 && warming1h > 0) continuation += clamp(accel / 1.5, 0, 1) * 0.04
  else if (accel < 0) exhaustion += clamp(Math.abs(accel) / 1.5, 0, 1) * 0.06

  if (spreadNow >= 5) continuation += clamp((spreadNow - 4) / 5, 0, 1) * 0.15
  else exhaustion += clamp((5 - spreadNow) / 5, 0, 1) * 0.12

  if (spreadChange > 0) continuation += clamp(spreadChange / 2, 0, 1) * 0.08
  else if (spreadChange < 0) exhaustion += clamp(Math.abs(spreadChange) / 2, 0, 1) * 0.1

  if (dewpointChange > 0.8) exhaustion += clamp((dewpointChange - 0.5) / 2, 0, 1) * 0.08

  if (coreTrend > 0) continuation += clamp(coreTrend / 2, 0, 1) * 0.1
  else if (coreTrend < 0) exhaustion += clamp(Math.abs(coreTrend) / 1.5, 0, 1) * 0.12

  if (primaryTrend > 0) continuation += clamp(primaryTrend / 2, 0, 1) * 0.14
  else if (primaryTrend < 0) exhaustion += clamp(Math.abs(primaryTrend) / 1.5, 0, 1) * 0.16

  if (primaryDelta > 0) continuation += clamp(primaryDelta / 3, 0, 1) * 0.08
  else if (primaryDelta < -1) exhaustion += clamp(Math.abs(primaryDelta + 1) / 3, 0, 1) * 0.12

  let cloudPenalty = 0
  if (cloudNow >= 2) cloudPenalty += 0.08
  if (cloudChange > 0) cloudPenalty += clamp(cloudChange / 2, 0, 1) * 0.08
  if (mountainCloudMax >= 2) cloudPenalty += 0.04
  if (mountainWxActive) cloudPenalty += 0.12
  if (warming1h >= 1.2 && primaryTrend > 0) cloudPenalty -= 0.03
  exhaustion += clamp(cloudPenalty, 0, 0.24)

  if (context.window_status === 'optimal') continuation += 0.08
  else if (context.window_status === 'pre_window') continuation += 0.03
  else if (context.window_status === 'degraded') exhaustion += 0.12
  else exhaustion += 0.25

  if (remainingModel > 0 && timeToPeak > 0) {
    continuation += clamp(remainingModel / 4, 0, 1) * 0.2 * modelTrust
  } else {
    exhaustion += 0.05
  }

  if (!suff.analysis_allowed) exhaustion = Math.max(exhaustion, 0.9)

  continuation = clamp(continuation, 0, 1)
  exhaustion = clamp(exhaustion, 0, 1)

  return {
    continuation_score: Number(continuation.toFixed(4)),
    exhaustion_score: Number(exhaustion.toFixed(4)),
    net_edge_score: Number((continuation - exhaustion).toFixed(4)),
    model_trust_score: Number(modelTrust.toFixed(4)),
  }
}

export function estimateMadridPeakWindowProjection(
  oracle: MadridOracleResult,
  scores: MadridWeatherScores,
): MadridPeakProjection {
  const station = oracle.facts.stationState
  const primary = oracle.facts.neighborStates.primaryUpwindState
  const model = oracle.facts.modelState
  const currentMax = safeNum(station.current_max_so_far)
  const currentTemp = safeNum(station.temp_now)
  const remainingModel = Math.max(0, safeNum(model?.remaining_model_warming))
  const modelTrust = scores.model_trust_score
  const continuation = scores.continuation_score
  const exhaustion = scores.exhaustion_score

  let obsGain = 0
  obsGain += clamp(safeNum(station.warming_rate_1h) / 2.5, 0, 1.6)
  obsGain += clamp(safeNum(station.spread_change_60m) / 2, 0, 0.5)
  obsGain += clamp(safeNum(primary.temp_trend_60m_mean) / 2, 0, 0.8)
  obsGain *= Math.max(0.2, continuation)
  obsGain *= 1 - 0.55 * exhaustion

  const modelGain =
    remainingModel *
    (0.45 + 0.55 * modelTrust) *
    Math.max(0.25, continuation) *
    (oracle.analysisContext.window_status === 'optimal'
      ? 1
      : oracle.analysisContext.window_status === 'pre_window'
        ? 0.95
        : oracle.analysisContext.window_status === 'degraded'
          ? 0.55
          : 0.2)

  const rawGain = clamp(obsGain + modelGain, 0, 11)
  const lowGain = clamp(rawGain * (0.35 + 0.2 * continuation) * (1 - 0.55 * exhaustion), 0, 6)
  const highGain = clamp(rawGain * (0.7 + 0.25 * continuation) * (1 - 0.2 * exhaustion), lowGain, 9)

  return {
    current_temp_c: Number(currentTemp.toFixed(2)),
    current_max_so_far_c: Number(currentMax.toFixed(2)),
    projected_additional_warming_low_c: Number(lowGain.toFixed(2)),
    projected_additional_warming_high_c: Number(highGain.toFixed(2)),
    projected_target_bucket_low: settlementRoundC(currentMax + lowGain),
    projected_target_bucket_high: settlementRoundC(currentMax + highGain),
    current_settlement_bucket_floor: settlementRoundC(currentMax),
    peak_anchor_time: model?.model_peak_time ?? null,
    hours_to_peak_anchor: model?.time_to_model_peak ?? null,
    peak_window_start: oracle.analysisContext.model_peak_window_start,
    peak_window_end: oracle.analysisContext.model_peak_window_end,
    peak_timing_label: oracle.analysisContext.model_peak_timing_label,
    model_consensus_score: oracle.analysisContext.model_consensus_score,
    ensemble_members: oracle.facts.modelEnsembleMembers ?? [],
  }
}

export function analyzeMadridCitySignals(
  facts: MadridFacts,
  dataSufficiency: MadridDataSufficiency,
): MadridCitySpecificAnalysis {
  if (!dataSufficiency.analysis_allowed) {
    return {
      cityType: 'high_plateau_inland_transport',
      diagnosticLabel: 'Madrid 数据不足',
      chainBias: 'insufficient_data',
      supportiveSignals: [],
      disruptiveSignals: [],
      keyMetrics: { status_codes: dataSufficiency.status_codes },
      summary: '当前数据不足以支持 Madrid 生产级升温链判断。',
    }
  }

  const station = facts.stationState
  const neighbors = facts.neighborStates
  const model = facts.modelState
  let score = 0
  const supportive: string[] = []
  const disruptive: string[] = []

  if (station.warming_rate_1h !== null && station.warming_rate_1h > 0) {
    supportive.push('LEMD 最近1小时仍在升温，锚点尚未出现明确转弱。')
    score += 1
  }
  if (station.spread_now !== null && station.spread_now >= 5) {
    supportive.push('LEMD 当前温露差较大，白天混合作用仍有延续空间。')
    score += 1
  }
  if (
    neighbors.primaryUpwindState.temp_trend_60m_mean !== null &&
    neighbors.primaryUpwindState.temp_trend_60m_mean > 0
  ) {
    supportive.push('主上风向站组仍在升温，说明区域输送背景尚未塌陷。')
    score += 1
  }
  if (model && model.model_temp_trend_1h !== null && model.model_temp_trend_1h > 0.5) {
    supportive.push('模式未来1小时仍指向继续升温，对 Madrid 后续冲高有辅助支持。')
    score += 1
  }

  if (station.cloud_code_now !== null && station.cloud_code_now >= 2) {
    disruptive.push('LEMD 当前云量偏多，短波辐射支撑可能已在减弱。')
    score -= 1
  }
  if (station.warming_rate_1h !== null && station.warming_rate_1h < 0) {
    disruptive.push('LEMD 最近1小时已转为降温，升温链更像正在衰减。')
    score -= 2
  }
  if (
    neighbors.primaryUpwindState.temp_delta_mean_vs_city !== null &&
    neighbors.primaryUpwindState.temp_delta_mean_vs_city < -1
  ) {
    disruptive.push('主上风向站组整体不如 Madrid 更暖，后续输送支撑偏弱。')
    score -= 1
  }
  if (neighbors.mountainState.wx_codes_present.some((wx) => /TS|RA|SH|DZ/i.test(wx))) {
    disruptive.push('山地区站已出现降水或对流天气码，需要警惕云系和出流边界破坏链路。')
    score -= 2
  }

  return {
    cityType: 'high_plateau_inland_transport',
    diagnosticLabel: 'Madrid 上风向输送与山区扰动诊断',
    chainBias: score >= 2 ? 'supportive' : score <= -2 ? 'disruptive' : 'mixed',
    supportiveSignals: supportive,
    disruptiveSignals: disruptive,
    keyMetrics: {
      spread_now: station.spread_now,
      warming_rate_1h: station.warming_rate_1h,
      primary_temp_delta_mean_vs_city: neighbors.primaryUpwindState.temp_delta_mean_vs_city,
      primary_temp_trend_60m_mean: neighbors.primaryUpwindState.temp_trend_60m_mean,
      mountain_wx_codes_present: neighbors.mountainState.wx_codes_present,
      status_codes: dataSufficiency.status_codes,
    },
    summary: '这些字段属于程序基于事实生成的结构化参考解释，不是原始观测本身。',
  }
}

export function buildMadridThesis(oracle: MadridOracleResult) {
  const station = oracle.facts.stationState
  const primary = oracle.facts.neighborStates.primaryUpwindState
  const thesis: string[] = []
  if (safeNum(station.warming_rate_1h) > 0) thesis.push('LEMD 近1小时仍在升温')
  if (safeNum(station.spread_now) >= 5) thesis.push('LEMD 当前温露差仍支持继续混合升温')
  if (safeNum(primary.temp_trend_60m_mean) > 0) thesis.push('主上风向站组仍在提供暖化背景')
  if ((oracle.facts.neighborStates.mountainState.wx_codes_present ?? []).length === 0) thesis.push('山区暂未出现明显降水或对流破坏信号')
  if (!thesis.length) thesis.push('当前缺少清晰的继续冲高结构支撑')
  return thesis.slice(0, 4)
}

export function buildMadridInvalidations(oracle: MadridOracleResult) {
  const station = oracle.facts.stationState
  const invalidations: string[] = []
  if (safeNum(station.warming_rate_1h) > 0) invalidations.push('如果 LEMD 近1小时升温转为0或负值，当前延续判断失效')
  if (safeNum(station.spread_change_60m) >= 0) invalidations.push('如果温露差开始收缩且露点回升，混合支撑会快速减弱')
  invalidations.push('如果主上风向站组停止升温或整体转冷，区域输送支撑失效')
  invalidations.push('如果山地区出现更明确降水、雷暴或增云信号，后续冲高空间应下修')
  return invalidations.slice(0, 4)
}

export function buildMadridSignalSummary(oracle: MadridOracleResult): MadridSignalSummary {
  const weatherScores = computeMadridWeatherScores(oracle)
  const peakWindowProjection = estimateMadridPeakWindowProjection(oracle, weatherScores)
  return {
    weather_scores: weatherScores,
    peak_window_projection: peakWindowProjection,
    thesis: buildMadridThesis(oracle),
    invalidations: buildMadridInvalidations(oracle),
  }
}
