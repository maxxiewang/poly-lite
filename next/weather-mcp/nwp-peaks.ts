export type NwpPoint = { time: string; temperature: number }
export type NwpModel = { key: string; label: string; points: NwpPoint[] }

const MODEL_KEYS = ['qweather', 'tomorrow', 'tomorrow_15m', 'hrrr_conus'] as const

function minuteOfDay(time: string) {
  return Number(time.slice(11, 13)) * 60 + Number(time.slice(14, 16))
}

export function analyzeNwpPeaks(input: {
  date: string
  localTime: string
  isUsCity: boolean
  models: NwpModel[]
  statuses: { qweather: string; tomorrow: string; tomorrow15m: string }
  errors: string[]
}) {
  const nowMinute = minuteOfDay(`${input.date}T${input.localTime}`)
  const selected = MODEL_KEYS.filter((key) => input.isUsCity || key !== 'hrrr_conus')
  const selectedErrors = input.errors.filter((error) => error.startsWith('和风天气:')
    || error.startsWith('Tomorrow.io:') || error.startsWith('Tomorrow.io 15 分钟:')
    || (input.isUsCity && error.startsWith('NOAA HRRR:')))
  const models = selected.map((key) => {
    const model = input.models.find((item) => item.key === key)
    const points = (model?.points ?? []).filter((point) => point.time.startsWith(`${input.date}T`)
      && Number.isFinite(point.temperature) && minuteOfDay(point.time) >= 360 && minuteOfDay(point.time) <= 1260)
      .sort((a, b) => a.time.localeCompare(b.time))
    const future = points.filter((point) => minuteOfDay(point.time) >= nowMinute)
    const peak = (rows: NwpPoint[]) => {
      if (!rows.length) return null
      const maxC = Math.max(...rows.map((point) => point.temperature))
      const ties = rows.filter((point) => point.temperature === maxC)
      return { temperatureC: maxC, firstLocal: ties[0].time.slice(11, 16), lastLocal: ties.at(-1)!.time.slice(11, 16), tiedPointCount: ties.length }
    }
    const sourceStatus = key === 'qweather' ? input.statuses.qweather
      : key === 'tomorrow' ? input.statuses.tomorrow
        : key === 'tomorrow_15m' ? input.statuses.tomorrow15m : undefined
    return {
      key, label: model?.label ?? key,
      status: points.length ? 'available' : sourceStatus ?? (selectedErrors.some((error) => error.startsWith('NOAA HRRR:')) ? 'failed' : 'missing'),
      pointCount: points.length, futurePointCount: future.length,
      firstCoveredLocal: points[0]?.time.slice(11, 16) ?? null,
      lastCoveredLocal: points.at(-1)?.time.slice(11, 16) ?? null,
      peakInAvailableForecast: peak(points),
      peakInRemainingForecast: peak(future),
      remainingPeakAtCoverageBoundary: future.length > 0 && future.at(-1)!.temperature === Math.max(...future.map((point) => point.temperature)),
      resolutionMinutes: key === 'tomorrow_15m' ? 15 : 60,
      providerGroup: key === 'qweather' ? 'qweather' : key.startsWith('tomorrow') ? 'tomorrow' : 'noaa',
    }
  })
  const futurePeaks = models.flatMap((model) => model.peakInRemainingForecast && !model.remainingPeakAtCoverageBoundary
    ? [{ minute: minuteOfDay(`${input.date}T${model.peakInRemainingForecast.firstLocal}`) }] : [])
  const first = futurePeaks.length ? Math.min(...futurePeaks.map((peak) => peak.minute)) : null
  const last = futurePeaks.length ? Math.max(...futurePeaks.map((peak) => peak.minute)) : null
  const format = (minute: number | null) => minute === null ? null : `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
  return {
    models,
    remainingPeakRangeLocal: { first: format(first), last: format(last), spreadMinutes: first === null || last === null ? null : last - first,
      excludedBoundaryPeakModels: models.filter((model) => model.remainingPeakAtCoverageBoundary).map((model) => model.key) },
    providerGroupsAvailable: Array.from(new Set(models.filter((model) => model.peakInRemainingForecast).map((model) => model.providerGroup))),
    errors: selectedErrors,
    interpretation: '各模型峰值是机场坐标处的预报温度最高点；同一提供商的1小时和15分钟曲线不算独立共识。剩余时段峰值仅在各自覆盖范围内计算；最高点落在覆盖末端的曲线不参与汇总时间范围，覆盖不完整时不能判断全天峰值。峰值时间范围用于安排观察，不是下单信号或市场结算结果。',
  }
}
