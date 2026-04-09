export const MUNICH_CITY_KEY = 'munich'
export const MUNICH_CITY_NAME = 'Munich'
export const MUNICH_STATION_ID = 'EDDM'
export const MUNICH_STATION_NAME = 'Munich Airport'
export const MUNICH_TIMEZONE = 'Europe/Berlin'

export type MunichWindowStatus = 'pre_window' | 'optimal' | 'degraded' | 'expired'
export type MunichChainBias = 'supportive' | 'mixed' | 'disruptive' | 'insufficient_data'
export type MunichFoehnSignal = 'supportive' | 'mixed' | 'disruptive'

export interface MunichStationState {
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

export interface MunichNeighborGroupState {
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

export interface MunichFoehnSignalState {
  signal: MunichFoehnSignal
  score: number
  north_station_count: number
  south_station_count: number
  north_temp_trend_60m_mean: number | null
  south_temp_delta_mean_vs_city: number | null
  south_spread_delta_mean_vs_city: number | null
  supportiveSignals: string[]
  disruptiveSignals: string[]
}

export interface MunichNeighborStates {
  coreNeighborState: MunichNeighborGroupState
  primaryUpwindState?: MunichNeighborGroupState
  secondaryUpwindState?: MunichNeighborGroupState
  foehnNorthState?: MunichNeighborGroupState
  foehnSouthState?: MunichNeighborGroupState
  foehnSignalState: MunichFoehnSignalState
}

export interface MunichModelEnsembleMember {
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

export interface MunichModelState {
  model_key: string
  model_label: string
  model_provider: string
  model_reference_time: string | null
  model_data_age_hours?: number | null
  model_temp_now: number | null
  model_dewpoint_now: number | null
  model_wind_speed_now: number | null
  model_wind_dir_now: number | null
  model_cloud_now: number | null
  model_radiation_now: number | null
  model_temp_plus1h: number | null
  model_temp_plus2h: number | null
  model_temp_plus3h: number | null
  model_cloud_plus1h?: number | null
  model_radiation_plus1h?: number | null
  model_wind_dir_plus1h?: number | null
  model_wind_speed_plus1h?: number | null
  model_temp_trend_1h: number | null
  model_temp_trend_2h: number | null
  model_cloud_change_1h?: number | null
  model_radiation_change_1h?: number | null
  model_wind_shift_risk?: number | null
  model_wind_speed_change_1h?: number | null
  model_peak_time: string | null
  time_to_model_peak: number | null
  remaining_model_warming: number | null
  model_peak_window_start?: string | null
  model_peak_window_end?: string | null
  model_consensus_score?: number | null
  peak_timing_label?: string | null
  peak_window_span_hours?: number | null
  ensemble_members?: MunichModelEnsembleMember[]
}

export interface MunichModelObservationAlignment {
  temp_model_minus_obs: number | null
  dewpoint_model_minus_obs: number | null
  wind_dir_model_vs_obs_diff: number | null
  wind_speed_model_minus_obs: number | null
  cloud_model_minus_obs: number | null
}

export interface MunichFacts {
  stationState: MunichStationState
  neighborStates: MunichNeighborStates
  modelState: MunichModelState | null
  modelEnsembleMembers: MunichModelEnsembleMember[]
  modelObservationAlignment: MunichModelObservationAlignment | null
}

export interface MunichAnalysisContext {
  local_time: string
  window_status: MunichWindowStatus
  analysis_mode: 'late_day' | 'daytime_heating' | 'early_day'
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

export interface MunichDataSufficiency {
  anchor_ok: boolean
  neighbor_count_ok: boolean
  core_neighbor_ok: boolean
  model_ok: boolean
  time_window_ok: boolean
  foehn_north_ok: boolean
  foehn_south_ok: boolean
  active_neighbor_count: number
  active_core_neighbor_count: number
  active_foehn_north_count: number
  active_foehn_south_count: number
  analysis_allowed: boolean
  foehn_analysis_allowed: boolean
  hard_block_codes: string[]
  soft_block_codes: string[]
  status_codes: string[]
  hard_block_reasons: string[]
  soft_block_reasons: string[]
  blocking_reasons: string[]
}

export interface MunichCitySpecificAnalysis {
  cityType: string
  diagnosticLabel: string
  chainBias: MunichChainBias
  supportiveSignals: string[]
  disruptiveSignals: string[]
  keyMetrics: Record<string, string | number | boolean | null | string[]>
  summary: string
}

export interface MunichOracleResult {
  cityKey: string
  cityName: string
  stationId: string
  observationNetwork: string
  latestTime: string
  analysisContext: MunichAnalysisContext
  dataSufficiency: MunichDataSufficiency
  facts: MunichFacts
  citySpecificAnalysis: MunichCitySpecificAnalysis
}

export interface MunichWeatherScores {
  continuation_score: number
  exhaustion_score: number
  net_edge_score: number
  model_trust_score: number
}

export interface MunichPeakProjection {
  current_temp_c: number
  current_max_so_far_c: number
  projected_additional_warming_low_c: number
  projected_additional_warming_high_c: number
  projected_target_bucket_low: number
  projected_target_bucket_high: number
  current_settlement_bucket_floor: number
  peak_anchor_time: string | null
  hours_to_peak_anchor: number | null
  within_peak_window_3h: boolean
  peak_window_start: string | null
  peak_window_end: string | null
  peak_timing_label: string | null
  model_consensus_score: number | null
  ensemble_members: MunichModelEnsembleMember[]
}

export interface MunichSignalSummary {
  weather_scores: MunichWeatherScores
  peak_window_projection: MunichPeakProjection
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

function getHourDecimalInMunich(date: Date) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: MUNICH_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const parts = formatter.formatToParts(date)
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0')
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0')
  return hour + minute / 60
}

export function computeMunichAnalysisContext(
  latestLocalTime: Date,
  modelState: MunichModelState | null,
): MunichAnalysisContext {
  const hourDecimal = getHourDecimalInMunich(latestLocalTime)
  let windowStatus: MunichWindowStatus
  let analysisMode: MunichAnalysisContext['analysis_mode']
  let note: string

  if (hourDecimal >= 17.5) {
    windowStatus = 'expired'
    analysisMode = 'late_day'
    note = '当前已接近或进入 Munich 白天升温尾声，后续刷高判断应明显降权。'
  } else if (hourDecimal >= 16) {
    windowStatus = 'degraded'
    analysisMode = 'late_day'
    note = '当前处于 Munich 升温链路尾段，仍可参考，但更应关注是否接近见顶。'
  } else if (hourDecimal >= 8) {
    windowStatus = 'optimal'
    analysisMode = 'daytime_heating'
    note = '当前处于 Munich 白天升温链路的主要分析窗口。'
  } else {
    windowStatus = 'pre_window'
    analysisMode = 'early_day'
    note = '当前尚偏早，Munich 日间混合和地面加热还没有完全展开。'
  }

  return {
    local_time: latestLocalTime.toISOString(),
    window_status: windowStatus,
    analysis_mode: analysisMode,
    degrade_after_hour: 16,
    stop_after_hour: 17.5,
    hours_to_model_peak: modelState?.time_to_model_peak ?? null,
    model_peak_timing_label: modelState?.peak_timing_label ?? null,
    model_peak_window_start: modelState?.model_peak_window_start ?? null,
    model_peak_window_end: modelState?.model_peak_window_end ?? null,
    model_consensus_score: modelState?.model_consensus_score ?? null,
    note,
    anchor_station: MUNICH_STATION_ID,
  }
}

export function computeMunichModelTrust(
  alignment: MunichModelObservationAlignment | null,
  modelState: MunichModelState | null,
) {
  if (!modelState) return 0.3
  let trust = 0.7
  const tempBias = Math.abs(safeNum(alignment?.temp_model_minus_obs, 0))
  const windBias = safeNum(alignment?.wind_dir_model_vs_obs_diff, 0)
  const cloudBias = Math.abs(safeNum(alignment?.cloud_model_minus_obs, 0))
  trust -= clamp(tempBias / 12, 0, 0.2)
  trust -= clamp(windBias / 180, 0, 0.12)
  trust -= clamp(cloudBias / 100, 0, 0.1)
  return clamp(trust, 0.3, 0.85)
}

export function computeMunichWeatherScores(oracle: MunichOracleResult): MunichWeatherScores {
  const context = oracle.analysisContext
  const suff = oracle.dataSufficiency
  const station = oracle.facts.stationState
  const neighbors = oracle.facts.neighborStates
  const core = neighbors.coreNeighborState
  const foehn = neighbors.foehnSignalState
  const model = oracle.facts.modelState
  const alignment = oracle.facts.modelObservationAlignment

  let continuation = 0
  let exhaustion = 0

  const warming1h = safeNum(station.warming_rate_1h)
  const warming2h = safeNum(station.warming_rate_2h)
  const accel = safeNum(station.warming_acceleration)
  const spreadNow = safeNum(station.spread_now)
  const spreadChange = safeNum(station.spread_change_60m)
  const cloudChange = safeNum(station.cloud_code_change_60m)
  const coreTempDelta = safeNum(core.temp_delta_mean_vs_city)
  const coreTrend = safeNum(core.temp_trend_60m_mean)
  const coreCloudMean = safeNum(core.cloud_code_mean)
  const coreCloudMax = safeNum(core.cloud_code_max)
  const remainingModel = Math.max(0, safeNum(model?.remaining_model_warming))
  const timeToPeak = safeNum(model?.time_to_model_peak)
  const cloudNow = safeNum(station.cloud_code_now)
  const modelTrust = computeMunichModelTrust(alignment, model)

  if (warming1h > 0) continuation += clamp(warming1h / 3, 0, 1) * 0.3
  else exhaustion += clamp(Math.abs(warming1h) / 1.5, 0, 1) * 0.35

  // Keep 2h rate and acceleration as secondary modifiers so we do not
  // repeatedly overreward the same short-term warming impulse from the anchor.
  if (warming2h > 0 && warming1h > 0) continuation += clamp(warming2h / 2, 0, 1) * 0.05
  else if (warming2h < 0 && warming1h <= 0) exhaustion += clamp(Math.abs(warming2h) / 1.5, 0, 1) * 0.06

  if (accel > 0 && warming1h > 0) continuation += clamp(accel / 1.5, 0, 1) * 0.04
  else if (accel < 0) exhaustion += clamp(Math.abs(accel) / 1.5, 0, 1) * 0.06

  if (spreadNow >= 5) continuation += clamp((spreadNow - 4) / 5, 0, 1) * 0.15
  else exhaustion += clamp((5 - spreadNow) / 5, 0, 1) * 0.12

  if (spreadChange > 0) continuation += clamp(spreadChange / 2, 0, 1) * 0.08
  else if (spreadChange < 0) exhaustion += clamp(Math.abs(spreadChange) / 2, 0, 1) * 0.1

  if (coreTempDelta >= -1) continuation += clamp((coreTempDelta + 1) / 2, 0, 1) * 0.08
  else exhaustion += clamp(Math.abs(coreTempDelta + 1) / 3, 0, 1) * 0.12

  if (coreTrend > 0) continuation += clamp(coreTrend / 2, 0, 1) * 0.1
  else if (coreTrend < 0) exhaustion += clamp(Math.abs(coreTrend) / 1.5, 0, 1) * 0.14

  if (foehn.signal === 'supportive' && suff.foehn_analysis_allowed) continuation += 0.1
  else if (foehn.signal === 'disruptive') exhaustion += 0.08

  let cloudPenalty = 0
  if (cloudNow >= 2) cloudPenalty += 0.08
  if (cloudChange > 0) cloudPenalty += clamp(cloudChange / 2, 0, 1) * 0.08
  if (coreCloudMean >= 1.5) cloudPenalty += 0.05
  if (coreCloudMax >= 2.5) cloudPenalty += 0.04
  if (warming1h >= 1.5 && spreadChange > 0) cloudPenalty -= 0.04
  exhaustion += clamp(cloudPenalty, 0, 0.22)

  if (context.window_status === 'optimal') continuation += 0.08
  else if (context.window_status === 'pre_window') continuation += 0.03
  else if (context.window_status === 'degraded') exhaustion += 0.12
  else if (context.window_status === 'expired') exhaustion += 0.25

  if (remainingModel > 0 && timeToPeak > 0) {
    continuation += clamp(remainingModel / 4, 0, 1) * 0.2 * modelTrust
  } else {
    exhaustion += 0.05
  }

  if (!suff.analysis_allowed) exhaustion = Math.max(exhaustion, 0.9)
  if (!suff.foehn_analysis_allowed) continuation -= 0.03

  continuation = clamp(continuation, 0, 1)
  exhaustion = clamp(exhaustion, 0, 1)
  const net = clamp(continuation - exhaustion, -1, 1)

  return {
    continuation_score: Number(continuation.toFixed(4)),
    exhaustion_score: Number(exhaustion.toFixed(4)),
    net_edge_score: Number(net.toFixed(4)),
    model_trust_score: Number(modelTrust.toFixed(4)),
  }
}

export function estimateMunichPeakWindowProjection(
  oracle: MunichOracleResult,
  scores: MunichWeatherScores,
): MunichPeakProjection {
  const station = oracle.facts.stationState
  const core = oracle.facts.neighborStates.coreNeighborState
  const model = oracle.facts.modelState
  const currentMax = safeNum(station.current_max_so_far)
  const currentTemp = safeNum(station.temp_now)
  const remainingModel = Math.max(0, safeNum(model?.remaining_model_warming))
  const modelTrust = scores.model_trust_score
  const continuation = scores.continuation_score
  const exhaustion = scores.exhaustion_score
  const context = oracle.analysisContext

  let obsGain = 0
  obsGain += clamp(safeNum(station.warming_rate_1h) / 2.5, 0, 1.6)
  obsGain += clamp(safeNum(station.spread_change_60m) / 2, 0, 0.5)
  obsGain += clamp(safeNum(core.temp_trend_60m_mean) / 2, 0, 0.8)
  obsGain *= Math.max(0.2, continuation)
  obsGain *= 1 - 0.55 * exhaustion

  const windowMultiplierMap: Record<MunichWindowStatus, number> = {
    pre_window: 0.95,
    optimal: 1,
    degraded: 0.55,
    expired: 0.2,
  }
  const modelGain =
    remainingModel *
    (0.45 + 0.55 * modelTrust) *
    Math.max(0.25, continuation) *
    windowMultiplierMap[context.window_status]
  let rawGain = clamp(obsGain + modelGain, 0, 11)

  const lowGain = clamp(rawGain * (0.35 + 0.2 * continuation) * (1 - 0.55 * exhaustion), 0, 6)
  const highGain = clamp(rawGain * (0.7 + 0.25 * continuation) * (1 - 0.2 * exhaustion), lowGain, 9)

  const hoursToPeakRaw =
    model?.time_to_model_peak ?? oracle.analysisContext.hours_to_model_peak ?? null
  const withinPeakWindow3h =
    hoursToPeakRaw !== null && Number.isFinite(hoursToPeakRaw) && hoursToPeakRaw >= 0 && hoursToPeakRaw <= 3

  return {
    current_temp_c: Number(currentTemp.toFixed(2)),
    current_max_so_far_c: Number(currentMax.toFixed(2)),
    projected_additional_warming_low_c: Number(lowGain.toFixed(2)),
    projected_additional_warming_high_c: Number(highGain.toFixed(2)),
    projected_target_bucket_low: settlementRoundC(currentMax + lowGain),
    projected_target_bucket_high: settlementRoundC(currentMax + highGain),
    current_settlement_bucket_floor: settlementRoundC(currentMax),
    peak_anchor_time: model?.model_peak_time ?? null,
    hours_to_peak_anchor:
      hoursToPeakRaw === null ? null : Number(hoursToPeakRaw.toFixed(2)),
    within_peak_window_3h: withinPeakWindow3h,
    peak_window_start: oracle.analysisContext.model_peak_window_start,
    peak_window_end: oracle.analysisContext.model_peak_window_end,
    peak_timing_label: oracle.analysisContext.model_peak_timing_label,
    model_consensus_score: oracle.analysisContext.model_consensus_score,
    ensemble_members: oracle.facts.modelEnsembleMembers ?? [],
  }
}

export function analyzeMunichCitySignals(
  facts: MunichFacts,
  dataSufficiency: MunichDataSufficiency,
): MunichCitySpecificAnalysis {
  if (!dataSufficiency.analysis_allowed) {
    return {
      cityType: 'temperate_plain_alpine_edge',
      diagnosticLabel: 'Munich 数据不足',
      chainBias: 'insufficient_data',
      supportiveSignals: [],
      disruptiveSignals: [],
      keyMetrics: { status_codes: dataSufficiency.status_codes },
      summary: '当前数据不足以支持 Munich 生产级升温链判断。',
    }
  }

  const station = facts.stationState
  const neighbors = facts.neighborStates
  const model = facts.modelState
  const core = neighbors.coreNeighborState
  const foehn = neighbors.foehnSignalState
  let score = 0
  const supportive: string[] = []
  const disruptive: string[] = []

  if (station.warming_rate_1h !== null && station.warming_rate_1h > 0) {
    supportive.push('EDDM 最近1小时仍在升温，说明地面加热仍在推进。')
    score += 1
  }
  if (station.spread_now !== null && station.spread_now >= 5) {
    supportive.push('Munich 当前温露差不小，白天混合仍有继续深化的空间。')
    score += 1
  }
  if (core.temp_delta_mean_vs_city !== null && core.temp_delta_mean_vs_city >= 0) {
    supportive.push('周边平原站整体不比 EDDM 更冷，说明区域背景并未拖累主站。')
    score += 1
  }
  if (model?.model_temp_trend_1h !== null && (model?.model_temp_trend_1h ?? 0) > 0.5) {
    supportive.push('模式未来1小时继续升温，对 Munich 后续抬温有支持。')
    score += 1
  }

  if (station.cloud_code_now !== null && station.cloud_code_now >= 2) {
    disruptive.push('EDDM 当前云量偏多，辐射支撑可能被削弱。')
    score -= 1
  }
  if (station.warming_rate_1h !== null && station.warming_rate_1h < 0) {
    disruptive.push('EDDM 最近1小时已转为降温，升温链路可能开始减弱。')
    score -= 2
  }
  if (core.dewpoint_delta_mean_vs_city !== null && core.dewpoint_delta_mean_vs_city > 2) {
    disruptive.push('周边站整体更湿，说明低层湿化不利于高效继续升温。')
    score -= 1
  }

  if (foehn.signal === 'supportive') {
    supportive.push('阿尔卑斯南北两侧站组出现暖干推进特征，Munich 可能存在焚风增强加分项。')
    score += 2
  } else if (foehn.signal === 'disruptive') {
    disruptive.push('阿尔卑斯焚风链路未获支持，Munich 更应按普通平原混合升温处理。')
    score -= 1
  }

  if (!dataSufficiency.foehn_analysis_allowed) {
    disruptive.push('焚风哨兵站不足，当前即使分析允许，也不能把焚风增强当成高置信主逻辑。')
  }

  return {
    cityType: 'temperate_plain_alpine_edge',
    diagnosticLabel: 'Munich 平原混合与阿尔卑斯边缘诊断',
    chainBias: score >= 2 ? 'supportive' : score <= -2 ? 'disruptive' : 'mixed',
    supportiveSignals: [...supportive, ...foehn.supportiveSignals.slice(0, 3)],
    disruptiveSignals: [...disruptive, ...foehn.disruptiveSignals.slice(0, 3)],
    keyMetrics: {
      spread_now: station.spread_now,
      warming_rate_1h: station.warming_rate_1h,
      core_temp_delta_mean_vs_city: core.temp_delta_mean_vs_city,
      core_dewpoint_delta_mean_vs_city: core.dewpoint_delta_mean_vs_city,
      foehn_signal: foehn.signal,
      foehn_score: foehn.score,
      foehn_analysis_allowed: dataSufficiency.foehn_analysis_allowed,
      status_codes: dataSufficiency.status_codes,
    },
    summary: '这些中文字段属于程序基于事实做的规则化解释，不是原始观测本身。',
  }
}

export function buildMunichThesis(
  oracle: MunichOracleResult,
  marketKind: 'exact' | 'le' | 'ge' = 'exact',
  bracketValueC?: number,
) {
  const station = oracle.facts.stationState
  const core = oracle.facts.neighborStates.coreNeighborState
  const thesis: string[] = []
  if (safeNum(station.warming_rate_1h) > 0) thesis.push('EDDM 近 1 小时仍在升温')
  if (safeNum(station.spread_now) >= 5) thesis.push('EDDM 当前温差结构仍支持继续干绝热混合')
  if (safeNum(core.temp_trend_60m_mean) > 0) thesis.push('周边 DWD 平原站点整体仍在升温')
  if (oracle.facts.neighborStates.foehnSignalState.signal === 'supportive') thesis.push('阿尔卑斯/焚风层面提供了额外顺风支持')
  if (marketKind === 'exact' && typeof bracketValueC === 'number') thesis.push(`这个信号针对精确的 ${bracketValueC}C 结算桶`)
  if (marketKind === 'le') thesis.push('这是下界桶，更适合作为升温衰竭时的对冲')
  if (marketKind === 'ge') thesis.push('这是上尾桶，只有在升温延续性特别强时才更有吸引力')
  if (!thesis.length) thesis.push('当前缺少明显的物理支撑，这个市场更适合先观察')
  return thesis.slice(0, 4)
}

export function buildMunichInvalidations(oracle: MunichOracleResult) {
  const station = oracle.facts.stationState
  const invalidations: string[] = []
  if (safeNum(station.warming_rate_1h) > 0) invalidations.push('如果 EDDM 的近 1 小时升温转为 0 或负值，信号失效')
  if (safeNum(station.spread_change_60m) >= 0) invalidations.push('如果 EDDM 的近 60 分钟温差变化转负，信号失效')
  invalidations.push('如果周边 DWD 平原站点近 60 分钟温度趋势转负，信号失效')
  invalidations.push('如果分析窗口恶化，但下一个目标桶仍未达到，信号失效')
  return invalidations.slice(0, 4)
}

export function buildMunichSignalSummary(oracle: MunichOracleResult): MunichSignalSummary {
  const weatherScores = computeMunichWeatherScores(oracle)
  const peakWindowProjection = estimateMunichPeakWindowProjection(oracle, weatherScores)
  return {
    weather_scores: weatherScores,
    peak_window_projection: peakWindowProjection,
    thesis: buildMunichThesis(oracle),
    invalidations: buildMunichInvalidations(oracle),
  }
}
