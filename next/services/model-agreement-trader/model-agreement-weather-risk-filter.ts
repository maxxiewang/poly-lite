export type WeatherRiskRegime =
  | 'observed_precipitation_6h'
  | 'observed_thunderstorm_24h'
  | 'humid_80pct'
  | 'low_cloud_2000ft'
  | 'snow_6h'
  | 'taf_precipitation'
  | 'taf_thunderstorm'
  | 'taf_amended_or_corrected'
  | 'clear_dry'

export type WeatherRiskRule = {
  station: string
  regime: WeatherRiskRegime
  label: string
  conditionSignals: number
  conditionSampleRatio: number
  conditionHitRate: number
  controlHitRate: number
  hitRateDifference: number
  classification: '观察' | '重点观察' | '无明显证据'
}

export type WeatherRiskDecision = {
  blocked: boolean
  matches: WeatherRiskRule[]
  reason: string | null
}

// Frozen from the leakage-safe 2025 first-tradable-signal audit. This is the
// single relatively worst eligible condition for every station. The caller
// explicitly chose all rows as conservative hard vetoes; classification is
// preserved in the database reason so weak evidence remains distinguishable.
export const MODEL_AGREEMENT_WEATHER_RISK_RULES: readonly WeatherRiskRule[] = [
  { station: 'FACT', regime: 'taf_precipitation', label: 'TAF预报降水', conditionSignals: 53, conditionSampleRatio: 0.197026, conditionHitRate: 0.830189, controlHitRate: 0.861111, hitRateDifference: -0.030922, classification: '无明显证据' },
  { station: 'LEMD', regime: 'taf_amended_or_corrected', label: 'TAF修正或更正', conditionSignals: 231, conditionSampleRatio: 0.652542, conditionHitRate: 0.861472, controlHitRate: 0.910569, hitRateDifference: -0.049097, classification: '无明显证据' },
  { station: 'LLBG', regime: 'taf_precipitation', label: 'TAF预报降水', conditionSignals: 71, conditionSampleRatio: 0.198880, conditionHitRate: 0.859155, controlHitRate: 0.870629, hitRateDifference: -0.011474, classification: '无明显证据' },
  { station: 'MMMX', regime: 'clear_dry', label: '晴朗干燥', conditionSignals: 64, conditionSampleRatio: 0.178273, conditionHitRate: 0.781250, controlHitRate: 0.891525, hitRateDifference: -0.110275, classification: '重点观察' },
  { station: 'ZBAA', regime: 'taf_amended_or_corrected', label: 'TAF修正或更正', conditionSignals: 33, conditionSampleRatio: 0.106452, conditionHitRate: 0.727273, controlHitRate: 0.826715, hitRateDifference: -0.099442, classification: '观察' },
  { station: 'RKPK', regime: 'humid_80pct', label: '决策时湿度≥80%', conditionSignals: 34, conditionSampleRatio: 0.094972, conditionHitRate: 0.794118, controlHitRate: 0.885802, hitRateDifference: -0.091685, classification: '观察' },
  { station: 'RKSI', regime: 'humid_80pct', label: '决策时湿度≥80%', conditionSignals: 50, conditionSampleRatio: 0.141243, conditionHitRate: 0.800000, controlHitRate: 0.891447, hitRateDifference: -0.091447, classification: '观察' },
  { station: 'RPLL', regime: 'clear_dry', label: '晴朗干燥', conditionSignals: 69, conditionSampleRatio: 0.192737, conditionHitRate: 0.768116, controlHitRate: 0.833910, hitRateDifference: -0.065794, classification: '观察' },
  { station: 'SAEZ', regime: 'taf_thunderstorm', label: 'TAF预报雷暴', conditionSignals: 73, conditionSampleRatio: 0.205056, conditionHitRate: 0.780822, controlHitRate: 0.819788, hitRateDifference: -0.038966, classification: '无明显证据' },
  { station: 'SBGR', regime: 'low_cloud_2000ft', label: '决策时云底≤2000英尺', conditionSignals: 34, conditionSampleRatio: 0.093923, conditionHitRate: 0.823529, controlHitRate: 0.908537, hitRateDifference: -0.085007, classification: '观察' },
  { station: 'UUWW', regime: 'snow_6h', label: '过去6小时降雪', conditionSignals: 30, conditionSampleRatio: 0.097403, conditionHitRate: 0.866667, controlHitRate: 0.938849, hitRateDifference: -0.072182, classification: '观察' },
  { station: 'ZUUU', regime: 'observed_thunderstorm_24h', label: '过去24小时实况雷暴', conditionSignals: 32, conditionSampleRatio: 0.089636, conditionHitRate: 0.750000, controlHitRate: 0.840000, hitRateDifference: -0.090000, classification: '观察' },
  { station: 'ZHCC', regime: 'taf_thunderstorm', label: 'TAF预报雷暴', conditionSignals: 33, conditionSampleRatio: 0.091667, conditionHitRate: 0.727273, controlHitRate: 0.813456, hitRateDifference: -0.086183, classification: '观察' },
  { station: 'ZSQD', regime: 'observed_precipitation_6h', label: '过去6小时实况降水', conditionSignals: 37, conditionSampleRatio: 0.102778, conditionHitRate: 0.783784, controlHitRate: 0.866873, hitRateDifference: -0.083089, classification: '观察' },
  { station: 'ZSJN', regime: 'taf_amended_or_corrected', label: 'TAF修正或更正', conditionSignals: 32, conditionSampleRatio: 0.151659, conditionHitRate: 0.750000, controlHitRate: 0.832402, hitRateDifference: -0.082402, classification: '观察' },
  { station: 'ZGGG', regime: 'taf_thunderstorm', label: 'TAF预报雷暴', conditionSignals: 150, conditionSampleRatio: 0.410959, conditionHitRate: 0.726667, controlHitRate: 0.827907, hitRateDifference: -0.101240, classification: '重点观察' },
  { station: 'ZGSZ', regime: 'humid_80pct', label: '决策时湿度≥80%', conditionSignals: 56, conditionSampleRatio: 0.154270, conditionHitRate: 0.803571, controlHitRate: 0.846906, hitRateDifference: -0.043334, classification: '无明显证据' },
  { station: 'ZHHH', regime: 'taf_amended_or_corrected', label: 'TAF修正或更正', conditionSignals: 54, conditionSampleRatio: 0.149171, conditionHitRate: 0.796296, controlHitRate: 0.870130, hitRateDifference: -0.073834, classification: '观察' },
  { station: 'ZSPD', regime: 'clear_dry', label: '晴朗干燥', conditionSignals: 168, conditionSampleRatio: 0.500000, conditionHitRate: 0.797619, controlHitRate: 0.857143, hitRateDifference: -0.059524, classification: '观察' },
  { station: 'ZUCK', regime: 'clear_dry', label: '晴朗干燥', conditionSignals: 118, conditionSampleRatio: 0.327778, conditionHitRate: 0.847458, controlHitRate: 0.892562, hitRateDifference: -0.045104, classification: '无明显证据' },
] as const

function percentage(value: number) {
  return `${(value * 100).toFixed(2)}%`
}

export function evaluateModelAgreementWeatherRisk(
  station: string,
  regimes: Record<string, unknown> | null | undefined,
  context: { triggerType?: string | null } = {},
): WeatherRiskDecision {
  const normalizedStation = station.trim().toUpperCase()
  const normalizedTrigger = context.triggerType?.trim().toUpperCase() ?? ''
  // SBGR often emits off-schedule reports. Polymarket can reprice immediately
  // after a SPECI, so prediction accuracy alone does not establish a tradable
  // edge. Preserve the signal in SQLite but never submit/carry an order from a
  // SPECI-triggered inference.
  if (normalizedStation === 'SBGR' && ['SPECI_NEW', 'SPECI_COR'].includes(normalizedTrigger)) {
    return {
      blocked: true,
      matches: [],
      reason: `speci_market_repricing_filter: SBGR ${normalizedTrigger}触发，盘口可能已随SPECI调整`,
    }
  }
  const stationRules = MODEL_AGREEMENT_WEATHER_RISK_RULES.filter(
    (rule) => rule.station === normalizedStation,
  )
  const matches = stationRules.filter((rule) => regimes?.[rule.regime] === true)
  if (!matches.length) return { blocked: false, matches: [], reason: null }
  const details = matches.map((rule) => (
    `${rule.label}（${rule.classification}；历史样本${rule.conditionSignals}，占比${percentage(rule.conditionSampleRatio)}，命中率差${percentage(rule.hitRateDifference)}）`
  ))
  return {
    blocked: true,
    matches,
    reason: `weather_risk_filter: ${details.join('；')}`,
  }
}
