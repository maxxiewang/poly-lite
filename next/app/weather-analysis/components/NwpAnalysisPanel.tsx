'use client'

type NwpHourlyPoint = {
  time: string
  temperature_2m: number | null
  cloud_cover?: number | null
  precipitation?: number | null
  relative_humidity_2m?: number | null
  dew_point_2m?: number | null
  wind_speed_10m?: number | null
  wind_direction_10m?: number | null
  wind_gusts_10m?: number | null
  pressure_msl?: number | null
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
  data?: NwpPanelData | null
  loading?: boolean
  error?: string | null
  onRefresh?: () => void
}

const TARGET_MODEL_KEYS = ['ecmwf_ifs', 'dwd_icon', 'gfs_global'] as const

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

function getChartPoints(points: NwpHourlyPoint[], width: number, height: number) {
  const valid = points.filter((point) => typeof point.temperature_2m === 'number' && Number.isFinite(point.temperature_2m))
  if (!valid.length) {
    return {
      linePath: '',
      areaPath: '',
      positions: [] as Array<{ x: number; y: number; label: string; value: number }>,
    }
  }

  const values = valid.map((point) => point.temperature_2m as number)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = Math.max(max - min, 1)
  const innerWidth = width - 24
  const innerHeight = height - 24

  const positions = valid.map((point, index) => {
    const x = 12 + (valid.length === 1 ? innerWidth / 2 : (index / (valid.length - 1)) * innerWidth)
    const value = point.temperature_2m as number
    const y = 12 + innerHeight - ((value - min) / range) * innerHeight
    return {
      x,
      y,
      value,
      label: formatHourMinute(point.time),
    }
  })

  const linePath = positions
    .map((position, index) => `${index === 0 ? 'M' : 'L'} ${position.x.toFixed(2)} ${position.y.toFixed(2)}`)
    .join(' ')

  const areaPath = `${linePath} L ${positions[positions.length - 1].x.toFixed(2)} ${(height - 12).toFixed(2)} L ${positions[0].x.toFixed(2)} ${(height - 12).toFixed(2)} Z`

  return { linePath, areaPath, positions }
}

function getChartWidth(pointCount: number) {
  if (pointCount <= 1) return 720
  return Math.max(720, 24 + (pointCount - 1) * 56)
}

function getModelAccent(modelKey: string) {
  if (modelKey === 'ecmwf_ifs') {
    return {
      stroke: '#0f766e',
      fill: 'rgba(20, 184, 166, 0.16)',
      dot: '#14b8a6',
      soft: 'from-teal-50 via-white to-cyan-50',
      border: 'border-teal-200',
    }
  }

  if (modelKey === 'gfs_global') {
    return {
      stroke: '#2563eb',
      fill: 'rgba(37, 99, 235, 0.16)',
      dot: '#3b82f6',
      soft: 'from-blue-50 via-white to-sky-50',
      border: 'border-blue-200',
    }
  }

  return {
    stroke: '#1d4ed8',
    fill: 'rgba(59, 130, 246, 0.16)',
    dot: '#3b82f6',
    soft: 'from-sky-50 via-white to-indigo-50',
    border: 'border-sky-200',
  }
}

export function NwpAnalysisPanel({
  data,
  loading = false,
  error,
  onRefresh,
}: NwpAnalysisPanelProps) {
  const models = data
    ? TARGET_MODEL_KEYS
        .map((key) => data.models.find((model) => model.modelKey === key))
        .filter((model): model is NwpModel => Boolean(model))
    : []

  return (
    <div className="mt-4 overflow-hidden rounded-[28px] border border-slate-200 bg-[linear-gradient(180deg,#ffffff,#f8fbff)] shadow-[0_12px_32px_rgba(15,23,42,0.06)]">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-4">
        <div>
          <div className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-500">ECMWF + DWD + GFS</div>
          <div className="mt-1 text-base font-semibold text-slate-950">
            {data ? `${data.cityName} ${data.localDate} 机场多模型曲线` : '机场多模型曲线'}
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

      {!error && loading ? (
        <div className="px-4 py-4">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-4 text-sm text-slate-500">
            正在按机场坐标加载 `ECMWF IFS`、`DWD ICON` 与 `NOAA GFS` ...
          </div>
        </div>
      ) : null}

      {!error && !loading && !data ? (
        <div className="px-4 py-4">
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-4 text-sm text-slate-500">
            这块区域已固定展示，等待机场模型数据返回。
          </div>
        </div>
      ) : null}

      {!error && !loading && data && !models.length ? (
        <div className="px-4 py-4">
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-4 text-sm text-slate-500">
            当前没有可展示的 `ECMWF IFS / DWD ICON / NOAA GFS` 数据。
          </div>
        </div>
      ) : null}

      {data && models.length ? (
        <div className="grid gap-3 px-4 py-4">
          {models.map((model) => {
            const timeline = getDayTimeline(model.hourly, data.localDate)
            const accent = getModelAccent(model.modelKey)
            const chartWidth = getChartWidth(timeline.length)
            const chart = getChartPoints(timeline, chartWidth, 180)

            return (
              <section
                key={model.modelKey}
                className={`overflow-hidden rounded-[24px] border bg-gradient-to-br ${accent.soft} ${accent.border} shadow-[0_8px_24px_rgba(15,23,42,0.04)]`}
              >
                <div className="px-4 py-4">
                  <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="text-lg font-semibold text-slate-950">{model.modelLabel}</div>
                        <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${freshnessTone(model.freshness.status)}`}>
                          {freshnessLabel(model.freshness.status)}
                        </span>
                      </div>
                      <div className="mt-1 text-sm text-slate-500">当天 06:00-23:00 温度走势</div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-2xl bg-white/80 px-3 py-2">
                        <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Now</div>
                        <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                          {formatTemp(model.current.temperature_2m)}
                        </div>
                      </div>
                      <div className="rounded-2xl bg-white/80 px-3 py-2">
                        <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Max</div>
                        <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                          {formatTemp(model.daily?.temperature_2m_max)}
                        </div>
                      </div>
                      <div className="rounded-2xl bg-white/80 px-3 py-2">
                        <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Peak</div>
                        <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                          {formatHourMinute(model.intradayPeak.peak_time)}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 rounded-[20px] border border-white/80 bg-white/85 px-3 py-3">
                    {timeline.length && chart.positions.length ? (
                      <div className="overflow-x-auto pb-2">
                        <div style={{ width: `${chartWidth}px` }}>
                          <svg viewBox={`0 0 ${chartWidth} 180`} className="h-44 w-full">
                            <defs>
                              <linearGradient id={`fill-${model.modelKey}`} x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor={accent.fill.replace('0.16', '0.28')} />
                                <stop offset="100%" stopColor={accent.fill.replace('0.16', '0.02')} />
                              </linearGradient>
                            </defs>

                            <path d={chart.areaPath} fill={`url(#fill-${model.modelKey})`} />

                            {chart.positions.map((position) => (
                              <line
                                key={`${model.modelKey}-${position.label}-grid`}
                                x1={position.x}
                                y1="16"
                                x2={position.x}
                                y2="168"
                                stroke="rgba(148, 163, 184, 0.14)"
                                strokeDasharray="4 6"
                              />
                            ))}

                            <path
                              d={chart.linePath}
                              fill="none"
                              stroke={accent.stroke}
                              strokeWidth="4"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />

                            {chart.positions.map((position) => (
                              <g key={`${model.modelKey}-${position.label}`}>
                                <circle cx={position.x} cy={position.y} r="5" fill={accent.dot} />
                                <circle cx={position.x} cy={position.y} r="2.5" fill="white" />
                                <text
                                  x={position.x}
                                  y={Math.max(position.y - 12, 16)}
                                  textAnchor="middle"
                                  fontSize="11"
                                  fill="#0f172a"
                                >
                                  {position.value.toFixed(1)}
                                </text>
                              </g>
                            ))}
                          </svg>

                          <div
                            className="mt-1 inline-grid gap-y-2 text-[11px] text-slate-500"
                            style={{
                              width: `${chartWidth}px`,
                              gridTemplateColumns: `repeat(${chart.positions.length}, minmax(56px, 1fr))`,
                            }}
                          >
                            {chart.positions.map((position) => (
                              <div key={`${model.modelKey}-${position.label}-axis`} className="text-center">
                                {position.label}
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-4 text-sm text-slate-500">
                        这个模型当前没有返回当天小时数据。
                      </div>
                    )}
                  </div>

                  <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
                    <span>最新有效 {formatHourMinute(model.freshness.latest_valid_time)}</span>
                    <a
                      href={model.docsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-cyan-700 transition-colors hover:text-cyan-800"
                    >
                      文档
                    </a>
                  </div>
                </div>
              </section>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
