'use client'

type NwpHourlyPoint = {
  time: string
  temperature_2m: number | null
}

type NwpModel = {
  modelKey: string
  modelLabel: string
  sourceApi: string
  docsUrl: string
  updateFrequencyHours: number
  current: {
    time: string | null
    temperature_2m: number | null
  }
  daily: {
    date: string
    temperature_2m_max: number | null
    temperature_2m_min: number | null
    diurnal_range_c: number | null
  } | null
  hourly: NwpHourlyPoint[]
  nextHours: NwpHourlyPoint[]
  intradayPeak: {
    peak_temp_c: number | null
    peak_time: string | null
    current_to_peak_delta_c: number | null
  }
  freshness: {
    latest_valid_time: string | null
    latest_valid_age_hours: number | null
    expected_update_interval_hours: number
    status: 'fresh' | 'aging' | 'stale' | 'unknown'
    note: string
  }
}

export type NwpPanelData = {
  cityKey: string
  cityName: string
  timezone: string
  generatedAt: string
  localDate: string
  thesis: string
  marketView: {
    high_temp_range_low_c: number | null
    high_temp_range_high_c: number | null
    high_temp_spread_c: number | null
  }
  metarRows: Array<{
    observed_at_utc: string
    observed_at_local: string
    temp_c: number | null
    raw_text: string
  }>
  models: NwpModel[]
}

type NwpAnalysisPanelProps = {
  data: NwpPanelData
  loading?: boolean
  error?: string | null
  onRefresh?: () => void
}

const TARGET_MODEL_KEYS = ['ecmwf_ifs', 'dwd_icon'] as const

function formatTemp(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${value.toFixed(1)}°C`
}

function formatHourMinute(value: string | null | undefined) {
  if (!value) return '--'
  const timePart = value.split('T')[1]
  return timePart ? timePart.slice(0, 5) : value
}

function freshnessTone(status: NwpModel['freshness']['status']) {
  if (status === 'fresh') return 'border-emerald-200 bg-emerald-50 text-emerald-700'
  if (status === 'aging') return 'border-amber-200 bg-amber-50 text-amber-700'
  if (status === 'stale') return 'border-rose-200 bg-rose-50 text-rose-700'
  return 'border-slate-200 bg-slate-50 text-slate-600'
}

function freshnessLabel(status: NwpModel['freshness']['status']) {
  if (status === 'fresh') return '较新'
  if (status === 'aging') return '接近更新'
  if (status === 'stale') return '可能过旧'
  return '未知'
}

function getDayTimeline(hourly: NwpHourlyPoint[], localDate: string) {
  const sameDay = hourly.filter((point) => point.time.startsWith(localDate))
  const daytime = sameDay.filter((point) => {
    const hour = Number(point.time.slice(11, 13))
    return Number.isFinite(hour) && hour >= 6 && hour <= 23
  })
  return daytime.length ? daytime : sameDay
}

export function NwpAnalysisPanel({
  data,
  loading = false,
  error,
  onRefresh,
}: NwpAnalysisPanelProps) {
  const models = TARGET_MODEL_KEYS
    .map((key) => data.models.find((model) => model.modelKey === key))
    .filter((model): model is NwpModel => Boolean(model))

  return (
    <div className="mt-4 overflow-hidden rounded-[28px] border border-slate-200 bg-[linear-gradient(180deg,#ffffff,#f8fbff)] shadow-[0_12px_32px_rgba(15,23,42,0.06)]">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-4">
        <div>
          <div className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-500">ECMWF + DWD</div>
          <div className="mt-1 text-base font-semibold text-slate-950">
            {data.cityName} {data.localDate} 当天逐小时模型
          </div>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:border-teal-200 hover:text-teal-700"
        >
          {loading ? '刷新中...' : '刷新模型'}
        </button>
      </div>

      {error ? (
        <div className="px-4 py-4">
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
        </div>
      ) : null}

      {!error && !models.length ? (
        <div className="px-4 py-4">
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-4 text-sm text-slate-500">
            这座城市当前接口里没有可展示的 ECMWF IFS / DWD ICON 数据。
          </div>
        </div>
      ) : null}

      {models.length ? (
        <div className="grid gap-3 px-4 py-4 lg:grid-cols-2">
          {models.map((model) => {
            const timeline = getDayTimeline(model.hourly, data.localDate)
            return (
              <section
                key={model.modelKey}
                className="overflow-hidden rounded-[24px] border border-slate-200 bg-white shadow-[0_8px_24px_rgba(15,23,42,0.04)]"
              >
                <div className="border-b border-slate-100 px-4 py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="text-lg font-semibold text-slate-950">{model.modelLabel}</div>
                    <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${freshnessTone(model.freshness.status)}`}>
                      {freshnessLabel(model.freshness.status)}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-2">
                    <div className="rounded-2xl bg-slate-50 px-3 py-2">
                      <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Now</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                        {formatTemp(model.current.temperature_2m)}
                      </div>
                    </div>
                    <div className="rounded-2xl bg-slate-50 px-3 py-2">
                      <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Max</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                        {formatTemp(model.daily?.temperature_2m_max)}
                      </div>
                    </div>
                    <div className="rounded-2xl bg-slate-50 px-3 py-2">
                      <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Peak</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                        {formatHourMinute(model.intradayPeak.peak_time)}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="px-4 py-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="text-sm font-medium text-slate-900">06:00-23:00 小时序列</div>
                    <a
                      href={model.docsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs font-medium text-cyan-700 transition-colors hover:text-cyan-800"
                    >
                      文档
                    </a>
                  </div>

                  {timeline.length ? (
                    <div className="grid gap-2 sm:grid-cols-3 xl:grid-cols-4">
                      {timeline.map((point) => (
                        <div
                          key={`${model.modelKey}-${point.time}`}
                          className="rounded-2xl border border-slate-200 bg-[linear-gradient(145deg,#ffffff,#f8fbff)] px-3 py-3"
                        >
                          <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">
                            {formatHourMinute(point.time)}
                          </div>
                          <div className="mt-1 font-mono text-base font-semibold text-slate-950">
                            {formatTemp(point.temperature_2m)}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-4 text-sm text-slate-500">
                      这个模型当前没有返回当天小时数据。
                    </div>
                  )}
                </div>
              </section>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
