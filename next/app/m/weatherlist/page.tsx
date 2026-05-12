'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  ExternalLink,
  Filter,
  Gauge,
  Radio,
  RefreshCw,
  Search,
  Wifi,
  WifiOff,
} from 'lucide-react'
import {
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import { WeatherEvidenceDialog } from '@/app/weather-market/components/WeatherEvidenceDialog'
import type { City } from '@/app/weatherlist/types'
import type { WeatherMarketCitySnapshot, WeatherMarketSnapshot } from '@/services/weather-market/types'

type SortMode = 'opportunity' | 'probability' | 'price' | 'timezone'
type FilterMode = 'all' | 'stable' | 'missing'

function formatPercent(value: number | null | undefined, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${(value * 100).toFixed(digits)}%`
}

function formatSignedPercent(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  const sign = value > 0 ? '+' : ''
  return `${sign}${(value * 100).toFixed(1)}%`
}

function formatNumber(value: number | null | undefined, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return value.toFixed(digits)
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
  return `${get('month')}.${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`
}

function statusLabel(snapshot: WeatherMarketSnapshot | null) {
  if (!snapshot) return '连接中'
  if (snapshot.discoveryStatus === 'discovering') return '发现市场中'
  if (snapshot.wsStatus === 'open') return '实时已连接'
  if (snapshot.wsStatus === 'connecting') return '实时连接中'
  if (snapshot.wsStatus === 'error') return '连接异常'
  if (snapshot.wsStatus === 'closed') return '重连中'
  return snapshot.outcomeCount > 0 ? '等待 tick' : '等待市场发现'
}

function CitySparkline({ city }: { city: WeatherMarketCitySnapshot }) {
  const leader = city.leader
  const rows = leader?.history.map((point) => ({
    time: formatTime(point.t),
    price: Number((point.p * 100).toFixed(2)),
  })) ?? []

  if (rows.length < 2) {
    return <div className="flex h-16 items-center justify-center text-xs text-gray-400">等待 tick</div>
  }

  return (
    <ResponsiveContainer width="100%" height={64}>
      <LineChart data={rows} margin={{ top: 8, right: 2, bottom: 4, left: 2 }}>
        <XAxis dataKey="time" hide />
        <YAxis hide domain={['dataMin - 2', 'dataMax + 2']} />
        <Tooltip
          formatter={(value) => [`${value}%`, '概率']}
          labelFormatter={(label) => `时间 ${label}`}
          contentStyle={{ borderRadius: 8, borderColor: '#e5e7eb', fontSize: 12 }}
        />
        <Line
          type="monotone"
          dataKey="price"
          stroke={leader?.changeSession != null && leader.changeSession < 0 ? '#e11d48' : '#0d9488'}
          strokeWidth={2.5}
          dot={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  )
}

function CityCard({
  city,
  localClock,
  onOpenEvidence,
}: {
  city: WeatherMarketCitySnapshot
  localClock: string
  onOpenEvidence: (city: City) => void
}) {
  const leader = city.leader

  return (
    <article className="border-b border-gray-100 bg-white px-4 py-3 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          className="min-w-0 text-left"
          onClick={() => onOpenEvidence(city.city)}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${city.status === 'active' ? 'bg-emerald-500' : city.status === 'missing' ? 'bg-gray-300' : 'bg-rose-500'}`} />
            <span className="truncate text-base font-semibold text-gray-950">{city.city.nameEn}</span>
            <span className="shrink-0 text-xs text-gray-400">{city.city.nameCn}</span>
          </div>
          <div className="mt-1 truncate text-xs text-gray-500">
            {city.city.airportCode || '--'} · {localClock}
          </div>
        </button>

        <div className="shrink-0 text-right">
          <div className="text-2xl font-bold tabular-nums text-gray-950">{formatPercent(leader?.currentPrice)}</div>
          <div className="text-[11px] text-gray-400">领先概率</div>
        </div>
      </div>

      <div className="mt-3 rounded-md bg-gray-50">
        <CitySparkline city={city} />
      </div>

      <div className="mt-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <div className="truncate text-sm font-medium text-gray-900">{leader?.label ?? (city.error || '未发现今日事件')}</div>
            {city.eventFound ? (
              <a
                href={city.href}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 text-gray-400"
                onClick={(event) => event.stopPropagation()}
                aria-label="打开 Polymarket"
              >
                <ExternalLink size={14} />
              </a>
            ) : null}
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {city.outcomes
              .filter((outcome) => outcome.assetId !== leader?.assetId)
              .slice(0, 3)
              .map((outcome) => (
                <span key={outcome.assetId} className="rounded border border-gray-200 bg-white px-1.5 py-0.5 text-[11px] text-gray-600">
                  {outcome.label} {formatPercent(outcome.currentPrice)}
                </span>
              ))}
          </div>
        </div>

        {city.stableCandidate ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-700">
            <Gauge size={12} />
            {formatNumber(leader?.stabilityScore, 0)}
          </span>
        ) : null}
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-md bg-gray-50 px-2 py-2">
          <div className={`inline-flex items-center justify-center gap-0.5 text-sm font-semibold ${(leader?.changeSession ?? 0) >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
            {(leader?.changeSession ?? 0) >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
            {formatSignedPercent(leader?.changeSession)}
          </div>
          <div className="text-[11px] text-gray-400">会话</div>
        </div>
        <div className="rounded-md bg-gray-50 px-2 py-2">
          <div className={`text-sm font-semibold ${(leader?.change1m ?? 0) >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
            {formatSignedPercent(leader?.change1m)}
          </div>
          <div className="text-[11px] text-gray-400">1 分钟</div>
        </div>
        <div className="rounded-md bg-gray-50 px-2 py-2">
          <div className="text-sm font-semibold text-gray-800">{formatPercent(leader?.spread, 1)}</div>
          <div className="text-[11px] text-gray-400">价差</div>
        </div>
      </div>
    </article>
  )
}

export default function MobileWeatherMarketPage() {
  const [snapshot, setSnapshot] = useState<WeatherMarketSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [sortMode, setSortMode] = useState<SortMode>('opportunity')
  const [filterMode, setFilterMode] = useState<FilterMode>('all')
  const [evidenceCity, setEvidenceCity] = useState<City | null>(null)
  const [clockNow, setClockNow] = useState(() => new Date())

  useEffect(() => {
    const source = new EventSource('/api/weather-market/stream')

    source.addEventListener('snapshot', (event) => {
      const payload = JSON.parse((event as MessageEvent).data) as WeatherMarketSnapshot
      setSnapshot(payload)
      setError(null)
    })

    source.addEventListener('error', () => {
      setError('实时行情连接中断，浏览器会自动重连')
    })

    return () => source.close()
  }, [])

  useEffect(() => {
    const interval = setInterval(() => setClockNow(new Date()), 1000)
    return () => clearInterval(interval)
  }, [])

  async function refreshDiscovery() {
    try {
      setError(null)
      const response = await fetch('/api/weather-market/snapshot?refresh=1', { cache: 'no-store' })
      const payload = (await response.json()) as WeatherMarketSnapshot
      setSnapshot(payload)
      if (!response.ok || !payload.success) {
        throw new Error(payload.detail || payload.error || '刷新失败')
      }
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : '刷新失败')
    }
  }

  const filteredCities = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase()
    return [...(snapshot?.cities ?? [])]
      .filter((city) => {
        const hasVisibleOutcome = city.outcomes.length > 0
        if (filterMode !== 'missing' && city.status === 'active' && !hasVisibleOutcome) return false
        if (normalizedQuery) {
          const haystack = `${city.city.nameEn} ${city.city.nameCn} ${city.city.airportCode ?? ''}`.toLowerCase()
          if (!haystack.includes(normalizedQuery)) return false
        }
        if (filterMode === 'stable') return city.stableCandidate && hasVisibleOutcome
        if (filterMode === 'missing') return city.status !== 'active'
        return true
      })
      .sort((left, right) => {
        if (sortMode === 'probability') return (right.leader?.currentPrice ?? -1) - (left.leader?.currentPrice ?? -1)
        if (sortMode === 'price') return (right.leader?.spread ?? 1) - (left.leader?.spread ?? 1)
        if (sortMode === 'timezone') return (left.city.id ?? 0) - (right.city.id ?? 0)
        const leftScore = (left.stableCandidate ? 100 : 0) + (left.leader?.stabilityScore ?? 0) + left.maxJumpScore * 100
        const rightScore = (right.stableCandidate ? 100 : 0) + (right.leader?.stabilityScore ?? 0) + right.maxJumpScore * 100
        return rightScore - leftScore
      })
  }, [filterMode, query, snapshot?.cities, sortMode])

  return (
    <div className="flex min-h-screen flex-col bg-gray-50">
      <header className="sticky top-0 z-10 border-b border-gray-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Radio className="text-teal-600" size={20} />
              <h1 className="text-lg font-bold text-gray-950">天气市场</h1>
            </div>
            <div className="mt-1 text-xs text-gray-500">
              {snapshot?.dateSlug ?? 'today'} · {snapshot ? `更新 ${formatTime(snapshot.generatedAt)}` : '正在启动行情'}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium ${snapshot?.wsStatus === 'open' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>
              {snapshot?.wsStatus === 'open' ? <Wifi size={12} /> : <WifiOff size={12} />}
              {statusLabel(snapshot)}
            </span>
            <button
              onClick={() => void refreshDiscovery()}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-600"
              aria-label="重新发现"
            >
              <RefreshCw size={15} />
            </button>
          </div>
        </div>

        {error || snapshot?.wsError ? (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <AlertTriangle size={14} />
            <span className="min-w-0 flex-1">{error || snapshot?.wsError}</span>
          </div>
        ) : null}

        <div className="mt-3 space-y-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={15} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索城市或机场"
              className="h-10 w-full rounded-md border border-gray-200 bg-gray-50 pl-9 pr-3 text-sm outline-none focus:border-teal-400"
            />
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <Filter size={15} className="shrink-0 text-gray-400" />
            {(['all', 'stable', 'missing'] as FilterMode[]).map((mode) => (
              <button
                key={mode}
                onClick={() => setFilterMode(mode)}
                className={`h-8 shrink-0 rounded-md px-3 text-xs font-medium ${filterMode === mode ? 'bg-gray-950 text-white' : 'bg-gray-100 text-gray-600'}`}
              >
                {mode === 'all' ? '全部' : mode === 'stable' ? '70%候选' : '未发现'}
              </button>
            ))}
            <select
              value={sortMode}
              onChange={(event) => setSortMode(event.target.value as SortMode)}
              className="h-8 shrink-0 rounded-md border border-gray-200 bg-white px-2 text-xs text-gray-700 outline-none focus:border-teal-400"
            >
              <option value="opportunity">机会优先</option>
              <option value="probability">概率排序</option>
              <option value="price">价差优先</option>
              <option value="timezone">城市顺序</option>
            </select>
          </div>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto">
        {filteredCities.length ? (
          <div className="divide-y divide-gray-100 bg-white">
            {filteredCities.map((city) => (
              <CityCard
                key={city.city.id}
                city={city}
                localClock={formatCityClock(city.city.timezone, clockNow)}
                onOpenEvidence={setEvidenceCity}
              />
            ))}
          </div>
        ) : (
          <div className="flex h-64 items-center justify-center px-6 text-center text-sm text-gray-500">
            {snapshot ? '没有符合条件的城市' : '正在等待天气市场快照'}
          </div>
        )}
      </main>

      <WeatherEvidenceDialog city={evidenceCity} onClose={() => setEvidenceCity(null)} />
    </div>
  )
}
