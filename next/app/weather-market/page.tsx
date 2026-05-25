'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Crosshair, ExternalLink, Gauge, RefreshCw, Search } from 'lucide-react'

import { PCLayout } from '@/components/layout/PCLayout'
import type { KillshotBucket, KillshotCandidate, KillshotScanResult } from '@/services/weather-killshot/types'

type RegionMode = 'asia' | 'europe' | 'americas' | 'other' | 'all'
type StatusMode = 'all' | 'match' | 'watch'

const REGION_OPTIONS: Array<{ value: RegionMode; label: string }> = [
  { value: 'asia', label: '亚洲' },
  { value: 'europe', label: '欧洲' },
  { value: 'americas', label: '美洲' },
  { value: 'other', label: '其他' },
  { value: 'all', label: '全部' },
]

const POLL_INTERVAL_MS = 60_000

function getRegionsParam(regions: RegionMode[]) {
  return regions.includes('all') ? 'all' : regions.join(',')
}

function formatPrice(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `$${value.toFixed(2)}`
}

function formatPercent(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${Math.round(value * 100)}%`
}

function formatMoney(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `$${Math.round(value).toLocaleString()}`
}

function formatTime(value: string | null | undefined) {
  if (!value) return '--'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '--'
  return date.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function getStatusStyle(status: KillshotCandidate['status']) {
  if (status === 'match') return 'border-emerald-200 bg-emerald-50 text-emerald-700'
  if (status === 'watch') return 'border-amber-200 bg-amber-50 text-amber-700'
  return 'border-slate-200 bg-slate-50 text-slate-500'
}

function getStatusLabel(status: KillshotCandidate['status']) {
  if (status === 'match') return '命中'
  if (status === 'watch') return '观察'
  return '偏弱'
}

function getPolymarketTradeUrl(assetId: string | null, slug: string) {
  if (!assetId) return `https://polymarket.com/event/${slug}`
  return `https://polymarket.com/event/${slug}?tid=${assetId}`
}

function MarketRow({ bucket, slug }: { bucket: KillshotBucket; slug: string }) {
  const yesUrl = getPolymarketTradeUrl(bucket.yesAssetId, slug)
  const noUrl = getPolymarketTradeUrl(bucket.noAssetId, slug)
  const yesPrice = bucket.yesPrice ?? 0
  const noPrice = bucket.noPrice ?? 0

  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <div className="min-w-[80px]">
        <div className="text-sm font-semibold text-slate-950">{bucket.tempC}°C</div>
        <div className="text-xs text-slate-400">{formatMoney(bucket.volume)} Vol.</div>
      </div>

      <div className="flex items-center gap-2">
        <div className="text-lg font-bold tabular-nums text-slate-950">{formatPercent(bucket.yesPrice)}</div>
      </div>

      <div className="flex items-center gap-1.5">
        <a
          href={yesUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-600"
        >
          Yes {formatPrice(bucket.yesPrice)}
        </a>
        <a
          href={noUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 rounded-md bg-rose-400 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
        >
          No {formatPrice(bucket.noPrice)}
        </a>
      </div>
    </div>
  )
}

function CandidateRow({ candidate }: { candidate: KillshotCandidate }) {
  const totalVolume = (candidate.target.volume ?? 0) + (candidate.hot.volume ?? 0)

  const buckets = [candidate.target, candidate.hot, ...(candidate.upper ? [candidate.upper] : [])]

  return (
    <article className="border-b border-slate-100 bg-white px-4 py-4 last:border-b-0 hover:bg-slate-50">
      <div className="grid grid-cols-[minmax(180px,0.8fr)_minmax(420px,1.6fr)_minmax(200px,0.8fr)_160px] items-start gap-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex rounded border px-2 py-1 text-xs font-semibold ${getStatusStyle(
                candidate.status
              )}`}
            >
              {getStatusLabel(candidate.status)}
            </span>
            <div className="truncate text-sm font-semibold text-slate-950">{candidate.city.nameEn}</div>
            <div className="shrink-0 text-xs text-slate-400">{candidate.city.nameCn}</div>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {candidate.city.airportCode || '--'} / score {candidate.score} / {formatTime(candidate.scannedAt)}
          </div>
        </div>

        <div className="min-w-0 divide-y divide-slate-100">
          {buckets.map((bucket) => (
            <MarketRow key={bucket.marketId} bucket={bucket} slug={candidate.eventSlug} />
          ))}
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-md border border-slate-200 bg-white px-2 py-2">
            <div className="text-sm font-bold tabular-nums text-slate-950">{candidate.meatScore}</div>
            <div className="mt-0.5 text-[11px] text-slate-400">A No肉</div>
          </div>
          <div className="rounded-md border border-slate-200 bg-white px-2 py-2">
            <div className="text-sm font-bold tabular-nums text-slate-950">{candidate.hotnessScore}</div>
            <div className="mt-0.5 text-[11px] text-slate-400">B热度</div>
          </div>
          <div className="rounded-md border border-slate-200 bg-white px-2 py-2">
            <div className="text-sm font-bold tabular-nums text-slate-950">{formatMoney(totalVolume)}</div>
            <div className="mt-0.5 text-[11px] text-slate-400">A+B量</div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-3">
          <div className="min-w-0 text-right text-xs text-slate-500">
            {candidate.reasons.slice(0, 2).map((reason) => (
              <div key={reason} className="truncate">
                {reason}
              </div>
            ))}
          </div>
          <a
            href={candidate.href}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
            title="打开 Polymarket"
          >
            <ExternalLink size={16} />
          </a>
        </div>
      </div>
    </article>
  )
}

export default function WeatherMarketPage() {
  const [snapshot, setSnapshot] = useState<KillshotScanResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState('')
  const [regions, setRegions] = useState<RegionMode[]>(['all'])
  const [statusMode, setStatusMode] = useState<StatusMode>('all')
  const regionsParam = useMemo(() => getRegionsParam(regions), [regions])

  const loadCandidates = useCallback(
    async (refresh = false) => {
      try {
        setLoading(true)
        setError(null)
        const response = await fetch(
          `/api/weather-killshot/candidates?regions=${encodeURIComponent(regionsParam)}${refresh ? '&refresh=1' : ''}`,
          {
            cache: 'no-store',
          }
        )
        const payload = (await response.json()) as KillshotScanResult
        setSnapshot(payload)
        if (!response.ok || !payload.success) {
          throw new Error(payload.detail || payload.error || '扫描失败')
        }
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : '扫描失败')
      } finally {
        setLoading(false)
      }
    },
    [regionsParam]
  )

  useEffect(() => {
    void loadCandidates(false)
    const interval = setInterval(() => void loadCandidates(false), POLL_INTERVAL_MS)
    return () => clearInterval(interval)
  }, [loadCandidates])

  function toggleRegion(region: RegionMode) {
    setRegions((current) => {
      if (region === 'all') return ['all']
      const base = current.includes('all') ? [] : current
      const next = base.includes(region) ? base.filter((item) => item !== region) : [...base, region]
      return next.length ? next : ['asia']
    })
  }

  const candidates = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase()
    return [...(snapshot?.candidates ?? [])].filter((candidate) => {
      if (statusMode === 'match' && candidate.status !== 'match') return false
      if (statusMode === 'watch' && candidate.status === 'weak') return false
      if (!normalizedQuery) return true
      const haystack = `${candidate.city.nameEn} ${candidate.city.nameCn} ${
        candidate.city.airportCode ?? ''
      }`.toLowerCase()
      return haystack.includes(normalizedQuery)
    })
  }, [query, snapshot?.candidates, statusMode])

  return (
    <PCLayout>
      <div className="min-h-[calc(100vh-64px)] bg-slate-100">
        <div className="mx-auto max-w-[1500px] px-4 py-5 sm:px-6 lg:px-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Crosshair className="text-rose-600" size={22} />
                <h1 className="text-xl font-semibold text-slate-950">天气雷达</h1>
                <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-600">
                  <Gauge size={13} />
                  60s 低频扫描
                </span>
              </div>
              <div className="mt-1 text-sm text-slate-500">
                {snapshot?.dateSlug ?? 'today'} / {snapshot ? `更新 ${formatTime(snapshot.generatedAt)}` : '等待扫描'}
              </div>
            </div>

            <button
              onClick={() => void loadCandidates(true)}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
              重新扫描
            </button>
          </div>

          {error ? (
            <div className="mb-4 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <AlertTriangle size={16} />
              {error}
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
                      selected ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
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
                className="h-10 w-full rounded-md border border-slate-200 pl-9 pr-3 text-sm outline-none focus:border-rose-400"
              />
            </div>

            <div className="flex items-center gap-2">
              {(['all', 'match', 'watch'] as StatusMode[]).map((mode) => (
                <button
                  key={mode}
                  onClick={() => setStatusMode(mode)}
                  className={`rounded-md px-3 py-2 text-sm font-medium ${
                    statusMode === mode ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {mode === 'all' ? '全部' : mode === 'match' ? '命中' : '观察以上'}
                </button>
              ))}
            </div>

            <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500">
              扫描 {snapshot?.scannedCityCount ?? 0} / 事件 {snapshot?.eventCount ?? 0} / 候选{' '}
              {snapshot?.candidateCount ?? 0}
            </div>
          </div>

          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="grid grid-cols-[minmax(180px,0.8fr)_minmax(420px,1.6fr)_minmax(200px,0.8fr)_160px] gap-5 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-500">
              <div>城市</div>
              <div>市场档位</div>
              <div>结构分</div>
              <div className="text-right">原因 / 链接</div>
            </div>

            {candidates.length ? (
              candidates.map((candidate) => <CandidateRow key={candidate.id} candidate={candidate} />)
            ) : (
              <div className="flex h-64 items-center justify-center px-6 text-center text-sm text-slate-500">
                {snapshot
                  ? '当前没有命中的最低开放档 No 结构。可以切换区域或稍后重新扫描。'
                  : '正在扫描当天盘口结构...'}
              </div>
            )}
          </div>
        </div>
      </div>
    </PCLayout>
  )
}
