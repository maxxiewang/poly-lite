'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ExternalLink,
  Filter,
  Pin,
  Radio,
  RefreshCw,
  Search,
  Wifi,
  WifiOff,
} from 'lucide-react'
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import { PCLayout } from '@/components/layout/PCLayout'
import type { WeatherMarketCitySnapshot, WeatherMarketSnapshot } from '@/services/weather-market/types'
import { WeatherEvidenceDialog } from './components/WeatherEvidenceDialog'
import type { City } from '@/app/weatherlist/types'

type FilterMode = 'all' | 'stable' | 'alerts' | 'missing'
type RegionMode = 'asia' | 'europe' | 'americas' | 'other' | 'all'

const REGION_OPTIONS: Array<{ value: RegionMode; label: string }> = [
  { value: 'asia', label: '亚洲' },
  { value: 'europe', label: '欧洲' },
  { value: 'americas', label: '美洲' },
  { value: 'other', label: '其他' },
  { value: 'all', label: '全部' },
]

function getRegionsParam(regions: RegionMode[]) {
  return regions.includes('all') ? 'all' : regions.join(',')
}

function formatPercent(value: number | null | undefined, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${(value * 100).toFixed(digits)}%`
}

function formatSignedPercent(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  const sign = value > 0 ? '+' : ''
  return `${sign}${(value * 100).toFixed(1)}%`
}

function formatTime(value: string | null | undefined) {
  if (!value) return '--'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '--'
  return date.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function formatCityClock(timeZone: string, date = new Date()) {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone,
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${get('month')}.${get('day')} · ${get('hour')}:${get('minute')}:${get('second')}`
}

function statusLabel(snapshot: WeatherMarketSnapshot | null) {
  if (!snapshot) return '连接中'
  if (snapshot.discoveryStatus === 'discovering') return '发现市场中'
  if (snapshot.wsStatus === 'open') return 'WebSocket 已连接'
  if (snapshot.wsStatus === 'connecting') return 'WebSocket 连接中'
  if (snapshot.wsStatus === 'error') return 'WebSocket 异常'
  if (snapshot.wsStatus === 'closed') return 'WebSocket 重连中'
  return snapshot.outcomeCount > 0 ? '等待 WS tick' : '等待市场发现'
}

function getSignalStyle(kind: string) {
  if (kind === 'bucket_shift_up') {
    return 'border-orange-200 bg-orange-50 text-orange-800'
  }
  if (kind === 'bucket_shift_down' || kind === 'drop' || kind === 'unlock_95') {
    return 'border-rose-200 bg-rose-50 text-rose-700'
  }
  return 'border-emerald-200 bg-emerald-50 text-emerald-700'
}

function signalKindLabel(kind: string) {
  if (kind === 'bucket_shift_up') return '上跳迁移'
  if (kind === 'bucket_shift_down') return '下跳迁移'
  if (kind === 'unlock_95') return '解锁风险'
  if (kind === 'drop') return '急跌'
  return '急拉'
}

const CHART_COLORS = ['#60a5fa', '#4f46e5', '#f59e0b']

function CitySparkline({ city }: { city: WeatherMarketCitySnapshot }) {
  const chartOutcomes = city.chartOutcomes.length ? city.chartOutcomes : city.outcomes.slice(0, 3)
  const labelByKey = new Map(chartOutcomes.map((outcome, index) => [`p${index}`, outcome.label]))
  const rowsByTime = new Map<string, Record<string, number | string>>()

  chartOutcomes.forEach((outcome, index) => {
    outcome.history.forEach((point) => {
      const row = rowsByTime.get(point.t) ?? { t: point.t, time: formatTime(point.t) }
      row[`p${index}`] = Number((point.p * 100).toFixed(2))
      rowsByTime.set(point.t, row)
    })
  })

  const rows = Array.from(rowsByTime.values()).sort((left, right) => {
    return new Date(String(left.t)).getTime() - new Date(String(right.t)).getTime()
  })

  if (rows.length < 2) {
    return <div className="flex h-36 items-center justify-center text-xs text-slate-400">等待 WS tick</div>
  }

  return (
    <div className="h-40 w-full">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
        {chartOutcomes.map((outcome, index) => (
          <div key={outcome.assetId} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: CHART_COLORS[index] }} />
            <span className="max-w-[150px] truncate">{outcome.label}</span>
            <span className="font-semibold tabular-nums text-slate-800">{formatPercent(outcome.currentPrice)}</span>
          </div>
        ))}
      </div>
      <ResponsiveContainer width="100%" height={128}>
        <LineChart data={rows} margin={{ top: 6, right: 4, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="#cbd5e1" strokeDasharray="1 6" />
          <XAxis dataKey="time" hide />
          <YAxis
            orientation="right"
            domain={[0, 100]}
            ticks={[0, 25, 50, 75, 100]}
            tickFormatter={(value) => `${value}%`}
            axisLine={false}
            tickLine={false}
            width={38}
            tick={{ fill: '#64748b', fontSize: 12 }}
          />
          <Tooltip
            formatter={(value, name) => [`${value}%`, labelByKey.get(String(name)) ?? '概率']}
            labelFormatter={(label) => `时间 ${label}`}
            contentStyle={{ borderRadius: 8, borderColor: '#e2e8f0', fontSize: 12 }}
          />
          {chartOutcomes.map((outcome, index) => (
            <Line
              key={outcome.assetId}
              type="monotone"
              dataKey={`p${index}`}
              stroke={CHART_COLORS[index]}
              strokeWidth={2.4}
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

function CityRow({
  city,
  localClock,
  onOpenEvidence,
  isPinned,
  onTogglePin,
}: {
  city: WeatherMarketCitySnapshot
  localClock: string
  onOpenEvidence: (city: City) => void
  isPinned: boolean
  onTogglePin: (cityId: number) => void
}) {
  const leader = city.leader
  const marketRows = (city.chartOutcomes.length ? city.chartOutcomes : city.outcomes).slice(0, 4)

  return (
    <div className="border-b border-slate-100 bg-white px-4 py-3 last:border-b-0 hover:bg-slate-50">
      <div className="grid grid-cols-[minmax(170px,0.75fr)_minmax(460px,2fr)_minmax(250px,0.95fr)] items-center gap-5">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => onTogglePin(city.city.id)}
              title={isPinned ? '取消置顶' : '置顶城市'}
              className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors ${
                isPinned ? 'border-blue-200 bg-blue-50 text-blue-600' : 'border-slate-200 bg-white text-slate-400 hover:text-slate-600'
              }`}
            >
              <Pin size={14} className={isPinned ? 'fill-current' : ''} />
            </button>
            <button
              type="button"
              className="flex min-w-0 items-center gap-2 text-left"
              onClick={() => onOpenEvidence(city.city)}
              title="查看机场实况与模型温度曲线"
            >
              <div className={`h-2.5 w-2.5 shrink-0 rounded-full ${city.status === 'active' ? 'bg-emerald-500' : city.status === 'missing' ? 'bg-slate-300' : 'bg-rose-500'}`} />
              <div className="truncate text-sm font-semibold text-slate-900">{city.city.nameEn}</div>
              <div className="shrink-0 text-xs text-slate-400">{city.city.nameCn}</div>
            </button>
          </div>
          <div className="mt-1 truncate text-xs text-slate-500">
            {city.city.airportCode || '--'} · {localClock}
          </div>
        </div>

        <div className="min-w-0">
          <CitySparkline city={city} />
        </div>

        <div className="min-w-0">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-500">盘口排行</div>
              {city.eventFound ? (
                <a
                  href={city.href}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 text-slate-400 hover:text-slate-700"
                  onClick={(event) => event.stopPropagation()}
                  title="打开 Polymarket"
                >
                  <ExternalLink size={14} />
                </a>
              ) : null}
            </div>
            <div className="space-y-1.5">
              {marketRows.length ? (
                marketRows.map((outcome, index) => {
                  const pricePct = typeof outcome.currentPrice === 'number' ? Math.max(0, Math.min(100, outcome.currentPrice * 100)) : 0
                  const fastMove =
                    typeof outcome.change1m === 'number' && Math.abs(outcome.change1m) >= 0.05
                      ? outcome.change1m
                      : null
                  return (
                    <div key={outcome.assetId} className={`rounded-md border px-2 py-1.5 ${index === 0 ? 'border-blue-200 bg-white' : 'border-slate-200 bg-white/80'}`}>
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: CHART_COLORS[index] ?? '#94a3b8' }}
                        />
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-slate-800">{outcome.label}</span>
                          <span className={`w-9 shrink-0 text-[10px] font-semibold ${fastMove == null ? 'text-transparent' : fastMove >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                            {fastMove == null ? '--' : fastMove >= 0 ? '快拉' : '快跌'}
                          </span>
                        </div>
                        <div className="shrink-0 text-sm font-bold tabular-nums text-slate-950">{formatPercent(outcome.currentPrice)}</div>
                        <div className={`w-14 shrink-0 text-right text-[11px] tabular-nums ${(outcome.change5m ?? 0) >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {formatSignedPercent(outcome.change5m)}
                        </div>
                      </div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${pricePct}%`,
                            backgroundColor: CHART_COLORS[index] ?? '#94a3b8',
                          }}
                        />
                      </div>
                    </div>
                  )
                })
              ) : (
                <div className="rounded-md border border-slate-200 bg-white px-2 py-3 text-xs text-slate-400">
                  {leader?.label ?? city.error ?? '未发现今日事件'}
                </div>
              )}
            </div>
          </div>
        </div>

      </div>

    </div>
  )
}

export default function WeatherMarketPage() {
  const [snapshot, setSnapshot] = useState<WeatherMarketSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [regions, setRegions] = useState<RegionMode[]>(['asia'])
  const [filterMode, setFilterMode] = useState<FilterMode>('all')
  const [evidenceCity, setEvidenceCity] = useState<City | null>(null)
  const [pinnedCityIds, setPinnedCityIds] = useState<number[]>([])
  const [clockNow, setClockNow] = useState(() => new Date())
  const regionsParam = useMemo(() => getRegionsParam(regions), [regions])

  useEffect(() => {
    const source = new EventSource(`/api/weather-market/stream?regions=${encodeURIComponent(regionsParam)}`)

    source.addEventListener('snapshot', (event) => {
      const payload = JSON.parse((event as MessageEvent).data) as WeatherMarketSnapshot
      setSnapshot(payload)
      setError(null)
    })

    source.addEventListener('error', () => {
      setError('实时行情连接中断，浏览器会自动重连')
    })

    return () => source.close()
  }, [regionsParam])

  useEffect(() => {
    const interval = setInterval(() => setClockNow(new Date()), 1000)
    return () => clearInterval(interval)
  }, [])

  async function refreshDiscovery() {
    try {
      setError(null)
      const response = await fetch(`/api/weather-market/snapshot?refresh=1&regions=${encodeURIComponent(regionsParam)}`, { cache: 'no-store' })
      const payload = (await response.json()) as WeatherMarketSnapshot
      setSnapshot(payload)
      if (!response.ok || !payload.success) {
        throw new Error(payload.detail || payload.error || '刷新失败')
      }
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : '刷新失败')
    }
  }

  function toggleRegion(region: RegionMode) {
    setRegions((current) => {
      if (region === 'all') return ['all']
      const base = current.includes('all') ? [] : current
      const next = base.includes(region) ? base.filter((item) => item !== region) : [...base, region]
      return next.length ? next : ['asia']
    })
  }

  function togglePinnedCity(cityId: number) {
    setPinnedCityIds((current) => {
      return current.includes(cityId) ? current.filter((id) => id !== cityId) : [...current, cityId]
    })
  }

  const filteredCities = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase()
    const signalCityNames = new Set((snapshot?.tradingSignals ?? []).map((signal) => signal.cityName))
    return [...(snapshot?.cities ?? [])]
      .filter((city) => {
        const hasVisibleOutcome = city.outcomes.length > 0
        const hasSignal = signalCityNames.has(city.city.nameEn)
        if (filterMode !== 'missing' && city.status === 'active' && !hasVisibleOutcome) return false
        if (normalizedQuery) {
          const haystack = `${city.city.nameEn} ${city.city.nameCn} ${city.city.airportCode ?? ''}`.toLowerCase()
          if (!haystack.includes(normalizedQuery)) return false
        }
        if (filterMode === 'stable') return city.stableCandidate && hasVisibleOutcome
        if (filterMode === 'alerts') return hasSignal
        if (filterMode === 'missing') return city.status !== 'active'
        return true
      })
      .sort((left, right) => {
        const leftPinned = pinnedCityIds.includes(left.city.id)
        const rightPinned = pinnedCityIds.includes(right.city.id)
        if (leftPinned !== rightPinned) return leftPinned ? -1 : 1
        if (leftPinned && rightPinned) {
          return pinnedCityIds.indexOf(left.city.id) - pinnedCityIds.indexOf(right.city.id)
        }
        return (left.city.id ?? 0) - (right.city.id ?? 0)
      })
  }, [filterMode, pinnedCityIds, query, snapshot?.cities, snapshot?.tradingSignals])

  return (
    <PCLayout>
      <div className="min-h-[calc(100vh-64px)] bg-slate-100">
        <div className="mx-auto max-w-[1500px] px-4 py-5 sm:px-6 lg:px-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Radio className="text-blue-600" size={22} />
                <h1 className="text-xl font-semibold text-slate-950">天气市场</h1>
                <span className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium ${snapshot?.wsStatus === 'open' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>
                  {snapshot?.wsStatus === 'open' ? <Wifi size={13} /> : <WifiOff size={13} />}
                  {statusLabel(snapshot)}
                </span>
              </div>
              <div className="mt-1 text-sm text-slate-500">
                {snapshot?.dateSlug ?? 'today'} · {snapshot ? `更新 ${formatTime(snapshot.generatedAt)}` : '正在启动实时行情'}
              </div>
            </div>

            <button
              onClick={() => void refreshDiscovery()}
              className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50"
            >
              <RefreshCw size={16} />
              重新发现
            </button>
          </div>

          {error || snapshot?.wsError ? (
            <div className="mb-4 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <AlertTriangle size={16} />
              {error || snapshot?.wsError}
            </div>
          ) : null}

          <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white p-3">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-slate-500">城市组</span>
              {REGION_OPTIONS.map((option) => {
                const selected = regions.includes(option.value)
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => toggleRegion(option.value)}
                    className={`rounded-md px-3 py-2 text-sm font-medium ${
                      selected ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>

            <div className="relative min-w-[260px] flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索城市或机场"
                className="h-10 w-full rounded-md border border-slate-200 pl-9 pr-3 text-sm outline-none focus:border-blue-400"
              />
            </div>

            <div className="flex items-center gap-2">
              <Filter size={16} className="text-slate-400" />
              {(['all', 'stable', 'alerts', 'missing'] as FilterMode[]).map((mode) => (
                <button
                  key={mode}
                  onClick={() => setFilterMode(mode)}
                  className={`rounded-md px-3 py-2 text-sm font-medium ${filterMode === mode ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                >
                  {mode === 'all' ? '全部' : mode === 'stable' ? '70%候选' : mode === 'alerts' ? '异动' : '未发现'}
                </button>
              ))}
            </div>

            <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500">
              城市顺序
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_340px]">
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="grid grid-cols-[minmax(170px,0.75fr)_minmax(460px,2fr)_minmax(250px,0.95fr)] gap-5 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-500">
                <div>城市</div>
                <div>前三档动态</div>
                <div>领先档位 / 概率</div>
              </div>
              {filteredCities.length ? (
                filteredCities.map((city) => (
                  <CityRow
                    key={city.city.id}
                    city={city}
                    localClock={formatCityClock(city.city.timezone, clockNow)}
                    onOpenEvidence={setEvidenceCity}
                    isPinned={pinnedCityIds.includes(city.city.id)}
                    onTogglePin={togglePinnedCity}
                  />
                ))
              ) : (
                <div className="flex h-64 items-center justify-center text-sm text-slate-500">
                  {snapshot ? '没有符合条件的城市' : '正在等待天气市场 WebSocket 快照'}
                </div>
              )}
            </div>

            <aside className="rounded-lg border border-slate-200 bg-white">
              <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
                <Activity size={17} className="text-rose-500" />
                <div className="text-sm font-semibold text-slate-900">交易异动</div>
              </div>
              <div className="max-h-[720px] overflow-auto p-3">
                {snapshot?.tradingSignals?.length ? (
                  <div className="space-y-2">
                    {snapshot.tradingSignals.map((signal) => (
                      <div key={signal.id} className={`rounded-md border px-3 py-2 ${getSignalStyle(signal.kind)}`}>
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="rounded bg-white/70 px-1.5 py-0.5 text-[11px] font-semibold">{signalKindLabel(signal.kind)}</span>
                              <span className="truncate text-sm font-semibold">{signal.cityName}</span>
                            </div>
                            <div className="mt-1 text-xs font-semibold">{signal.title}</div>
                          </div>
                          <div className="shrink-0 text-xs opacity-70">{formatTime(signal.at)}</div>
                        </div>
                        <div className="mt-2 text-xs">
                          {signal.detail}
                        </div>
                        <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                          <div className="rounded bg-white/70 px-2 py-1">
                            <div className="truncate font-medium">{signal.primaryLabel}</div>
                            <div className="mt-0.5 flex items-center justify-between gap-2 tabular-nums">
                              <span>{formatPercent(signal.primaryPrice)}</span>
                              <span>{formatSignedPercent(signal.primaryChange5m)}</span>
                            </div>
                          </div>
                          {signal.secondaryLabel ? (
                            <div className="rounded bg-white/70 px-2 py-1">
                              <div className="truncate font-medium">{signal.secondaryLabel}</div>
                              <div className="mt-0.5 flex items-center justify-between gap-2 tabular-nums">
                                <span>{formatPercent(signal.secondaryPrice)}</span>
                                <span>{formatSignedPercent(signal.secondaryChange5m)}</span>
                              </div>
                            </div>
                          ) : (
                            <div className="rounded bg-white/50 px-2 py-1 opacity-70">
                              <div>1m</div>
                              <div className="mt-0.5 tabular-nums">{formatSignedPercent(signal.primaryChange1m)}</div>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex h-40 items-center justify-center text-sm text-slate-400">暂无交易异动</div>
                )}
              </div>
            </aside>
          </div>
        </div>
      </div>

      <WeatherEvidenceDialog city={evidenceCity} onClose={() => setEvidenceCity(null)} />
    </PCLayout>
  )
}
