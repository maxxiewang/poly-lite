'use client'

import type { ReactNode } from 'react'
import { CloudSun, ExternalLink, MapPin, RefreshCw } from 'lucide-react'

import { WeatherCardShell } from '@/app/weatherlist/components/WeatherCardShell'
import type { City } from '@/app/weatherlist/types'

type RankedMarket = {
  id: string
  label: string
  question: string
  slug: string
  yesPrice: number | null
}

type TomorrowData = {
  date: string
  resolvedLocation: string
  coordinates: {
    lat: number | null
    lon: number | null
  }
  todayHighTempC: number | null
  todayLowTempC: number | null
  todayAvgTempC: number | null
  peakTimeLocal: string | null
  peakHours: Array<{
    time: string
    localTime: string
    temperature: number | null
    apparent: number | null
  }>
}

type WeatherMarketRankingCardProps = {
  city: City
  href: string
  expanded: boolean
  onToggle: () => void
  onRefresh?: () => void
  onLoadTomorrow?: () => void
  localDate?: string
  localTime?: string
  loading?: boolean
  error?: string | null
  tomorrowLoading?: boolean
  tomorrowError?: string | null
  tomorrowData?: TomorrowData | null
  metarLoading?: boolean
  metarError?: string | null
  metarRows?: Array<{
    observed_at_utc: string
    observed_at_local: string
    raw_text: string
  }>
  tafLoading?: boolean
  tafError?: string | null
  taf?: {
    issued_at_utc: string | null
    raw_text: string
  } | null
  topMarkets?: RankedMarket[]
}

function formatPercent(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${(value * 100).toFixed(value >= 0.1 ? 1 : 2)}%`
}

function formatTemp(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${value.toFixed(1)}°C`
}

function buildCompactMarketTitle(market: RankedMarket) {
  const compact = market.question
    .replace(/^Will the highest temperature in .*? be /i, '')
    .replace(/\?$/, '')
    .replace(/\s+on\s+[A-Za-z]+\s+\d{1,2}$/i, '')
  return compact || market.label
}

function probabilityWidth(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0%'
  const clamped = Math.max(0, Math.min(1, value))
  return `${clamped * 100}%`
}

const CITY_GRADE_MAP: Record<string, 'A' | 'B' | 'C'> = {
  NZWN: 'B',
  RKSI: 'B',
  RJTT: 'B',
  RKPK: 'B',
  ZBAA: 'B',
  ZUUU: 'C',
  ZUCK: 'C',
  ZSPD: 'B',
  ZGSZ: 'B',
  RCSS: 'B',
  ZHHH: 'B',
  VHHH: 'B',
  WSSS: 'C',
  WMKK: 'C',
  WIHH: 'C',
  VILK: 'C',
  UUWW: 'A',
  LTAC: 'A',
  LTFM: 'B',
  OEJN: 'A',
  LLBG: 'B',
  EFHK: 'A',
  FACT: 'B',
  EPWA: 'A',
  LFPG: 'A',
  LIMC: 'A',
  EDDM: 'A',
  LEMD: 'A',
  EHAM: 'B',
  DNMM: 'C',
  EGLC: 'B',
  SAEZ: 'A',
  SBGR: 'C',
  CYYZ: 'B',
  KLGA: 'B',
  KMIA: 'C',
  MPMG: 'C',
  KATL: 'B',
  KORD: 'B',
  KAUS: 'B',
  KDAL: 'B',
  KHOU: 'B',
  MMMX: 'C',
  KBKF: 'B',
  KLAX: 'B',
  KSFO: 'B',
  KSEA: 'B',
}

function getGradeStyles(grade: 'A' | 'B' | 'C') {
  if (grade === 'A') return 'border-emerald-200 bg-emerald-50 text-emerald-700'
  if (grade === 'B') return 'border-amber-200 bg-amber-50 text-amber-700'
  return 'border-rose-200 bg-rose-50 text-rose-700'
}

function renderTitle(city: City): ReactNode {
  const grade = city.airportCode ? CITY_GRADE_MAP[city.airportCode] : undefined

  return (
    <span className="inline-flex items-center gap-2">
      <span>{`${city.nameEn} | ${city.nameCn}`}</span>
      {grade ? (
        <span
          className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full border px-1.5 text-[11px] font-semibold ${getGradeStyles(grade)}`}
        >
          {grade}
        </span>
      ) : null}
    </span>
  )
}

export function WeatherMarketRankingCard({
  city,
  href,
  expanded,
  onToggle,
  onRefresh,
  onLoadTomorrow,
  localDate,
  localTime,
  loading = false,
  error,
  tomorrowLoading = false,
  tomorrowError,
  tomorrowData,
  metarLoading = false,
  metarError,
  metarRows,
  tafLoading = false,
  tafError,
  taf,
  topMarkets,
}: WeatherMarketRankingCardProps) {
  return (
    <WeatherCardShell
      expanded={expanded}
      onToggle={onToggle}
      href={href}
      title={renderTitle(city)}
      subtitle={`${city.airportCode || '--'} | ${localDate || '--'}`}
      localTime={localTime}
      headerClassName="bg-[linear-gradient(120deg,rgba(13,148,136,0.08),rgba(14,165,233,0.04),rgba(15,23,42,0.02))]"
      accentClassName="hover:text-teal-600"
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              onLoadTomorrow?.()
            }}
            className="rounded-full border border-slate-200 bg-white/90 p-2 text-slate-500 transition-all hover:border-sky-200 hover:text-sky-600"
            aria-label={`Load Tomorrow.io forecast for ${city.nameEn}`}
          >
            <CloudSun className={`h-4 w-4 ${tomorrowLoading ? 'animate-pulse' : ''}`} />
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              onRefresh?.()
            }}
            className="rounded-full border border-slate-200 bg-white/90 p-2 text-slate-500 transition-all hover:border-teal-200 hover:text-teal-600"
            aria-label={`Refresh ${city.nameEn} market data`}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      }
    >
      {loading ? (
        <div className="rounded-3xl border border-slate-200 bg-[linear-gradient(135deg,#f8fafc,#eef6ff)] px-5 py-8 text-sm text-slate-500">
          正在刷新这座城市的盘口数据...
        </div>
      ) : error ? (
        <div className="rounded-3xl border border-rose-200 bg-rose-50 px-5 py-7 text-sm text-rose-700">
          {error}
        </div>
      ) : (
        <>
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1.7fr)_minmax(220px,1fr)]">
            <div className="grid gap-2.5">
              {(topMarkets ?? []).map((market) => (
                <div
                  key={market.id}
                  className="relative overflow-hidden rounded-[24px] border border-slate-200 bg-[linear-gradient(145deg,#ffffff,#f8fbff)] px-3.5 py-2.5 shadow-[0_8px_20px_rgba(15,23,42,0.04)]"
                >
                  <div className="absolute inset-x-0 top-0 h-px bg-[linear-gradient(90deg,rgba(13,148,136,0),rgba(13,148,136,0.5),rgba(14,165,233,0))]" />

                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="line-clamp-2 text-base font-semibold tracking-tight text-slate-950">
                        {buildCompactMarketTitle(market)}
                      </div>
                    </div>

                    <a
                      href={market.slug ? `https://polymarket.com/event/${market.slug}` : href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 rounded-2xl border border-slate-200 bg-white/90 p-1.5 text-slate-500 transition-all hover:border-teal-200 hover:text-teal-600"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </div>

                  <div className="mt-2.5">
                    <div className="font-mono text-[1.65rem] font-semibold leading-none tracking-tight text-slate-950">
                      {formatPercent(market.yesPrice)}
                    </div>

                    <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-[linear-gradient(90deg,#14b8a6,#0ea5e9)] transition-all duration-500"
                        style={{ width: probabilityWidth(market.yesPrice) }}
                      />
                    </div>
                  </div>
                </div>
              ))}

              {topMarkets?.length ? null : (
                <div className="rounded-[24px] border border-slate-200 bg-[linear-gradient(145deg,#ffffff,#f8fbff)] px-4 py-4 text-sm text-slate-500">
                  当前没有可展示的活跃盘口。
                </div>
              )}
            </div>

            <div className="relative overflow-hidden rounded-[28px] border border-slate-200 bg-[linear-gradient(180deg,#f8fbff,#f4f7fb)] px-4 py-4 shadow-[0_8px_20px_rgba(15,23,42,0.04)]">
              <div className="absolute right-0 top-0 h-20 w-20 rounded-full bg-sky-100/40 blur-2xl" />
              <div className="relative">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <MapPin className="h-3.5 w-3.5 text-sky-600" />
                  Tomorrow.io
                </div>

                {!tomorrowData && !tomorrowLoading && !tomorrowError ? (
                  <div className="mt-3 rounded-2xl border border-dashed border-slate-200 bg-white/70 px-3 py-4 text-[13px] text-slate-500">
                    点击上方 `T` 按钮后，请求这个机场今天可能的最高温度。
                  </div>
                ) : null}

                {tomorrowLoading ? (
                  <div className="mt-3 rounded-2xl border border-slate-200 bg-white/80 px-3 py-4 text-[13px] text-slate-500">
                    正在请求 Tomorrow.io 预测...
                  </div>
                ) : null}

                {tomorrowError ? (
                  <div className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 px-3 py-4 text-[13px] text-rose-700">
                    {tomorrowError}
                  </div>
                ) : null}

                {tomorrowData ? (
                  <div className="mt-3 grid gap-2.5">
                    <div className="rounded-2xl border border-white/70 bg-white/80 px-3 py-2.5">
                      <div className="text-[11px] uppercase tracking-[0.24em] text-slate-400">Today High</div>
                      <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-950">
                        {formatTemp(tomorrowData.todayHighTempC)}
                      </div>
                      <div className="mt-1 text-[12px] text-slate-500">
                        峰值时间 {tomorrowData.peakTimeLocal || '--'}
                      </div>
                    </div>

                    <div className="rounded-2xl border border-white/70 bg-white/80 px-3 py-2.5">
                      <div className="text-[11px] uppercase tracking-[0.24em] text-slate-400">Coords</div>
                      <div className="mt-1.5 font-mono text-[13px] text-slate-900">
                        {city.latitude?.toFixed(4) || '--'}, {city.longitude?.toFixed(4) || '--'}
                      </div>
                    </div>

                    <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/80 px-3 py-3">
                      <div className="text-[11px] uppercase tracking-[0.24em] text-slate-400">Peak Hours</div>
                      <div className="mt-2 grid gap-1.5">
                        {tomorrowData.peakHours.slice(0, 3).map((entry) => (
                          <div key={entry.time} className="flex items-center justify-between text-[13px] text-slate-600">
                            <span>{entry.localTime}</span>
                            <span className="font-mono text-slate-900">{formatTemp(entry.temperature)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <div className="mt-3 rounded-[24px] border border-slate-200 bg-[linear-gradient(180deg,#fafcff,#f5f8fc)] px-4 py-3 shadow-[0_8px_20px_rgba(15,23,42,0.04)]">
            {metarLoading || tafLoading ? (
              <div className="rounded-2xl border border-slate-200 bg-white/80 px-3 py-3 text-[13px] text-slate-500">
                正在加载机场报文...
              </div>
            ) : null}

            {metarError ? (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 px-3 py-3 text-[13px] text-rose-700">
                {metarError}
              </div>
            ) : null}

            {tafError ? (
              <div className="mt-2 rounded-2xl border border-rose-200 bg-rose-50 px-3 py-3 text-[13px] text-rose-700">
                {tafError}
              </div>
            ) : null}

            {!metarLoading && !tafLoading && !metarError && !tafError && !(metarRows?.length) && !taf ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-white/70 px-3 py-3 text-[13px] text-slate-500">
                暂时没有可展示的机场报文。
              </div>
            ) : null}

            {(metarRows?.length || taf) ? (
              <div className="overflow-hidden rounded-2xl border border-white/70 bg-white/90">
                {metarRows?.map((row) => (
                  <div
                    key={`${row.observed_at_utc}-${row.raw_text}`}
                    className="border-b border-slate-100 px-3 py-2"
                  >
                    <div className="text-[10px] uppercase tracking-[0.18em] text-slate-400">
                      {row.observed_at_local}
                    </div>
                    <div className="font-mono text-[12px] leading-4 text-slate-800 break-all">
                      {row.raw_text}
                    </div>
                  </div>
                ))}

                {taf ? (
                  <div className="px-3 py-2">
                    {taf.issued_at_utc ? (
                      <div className="text-[10px] uppercase tracking-[0.18em] text-slate-400">
                        {taf.issued_at_utc}
                      </div>
                    ) : null}
                    <div className="font-mono text-[12px] leading-4 text-slate-800 break-all">
                      {taf.raw_text}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </>
      )}
    </WeatherCardShell>
  )
}
