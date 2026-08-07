'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, BrainCircuit, CalendarDays, RefreshCw, Route, X } from 'lucide-react'

import type { City } from '@/app/weatherlist/types'
import { getWeatherModelProductionRouteWindows, getWeatherModelQuality } from '@/services/weather-model/trained-stations'

type ModelInferenceRow = {
  id: number
  localDate: string
  localHour: number
  triggerType: string
  triggerAtLocal: string | null
  modelVersion: string
  predictedTmaxC: number | null
  fusionPredictionC: number | null
  metarPredictionC: number | null
  maxTemperatureSoFarC: number | null
  predictionRoute: 'taf_metar_fusion' | 'metar' | null
  status: 'pending' | 'succeeded' | 'failed' | 'skipped'
  latencyMs: number | null
  error: string | null
}

type ModelInferenceResponse = {
  success: boolean
  configured?: boolean
  localDate?: string
  rows?: ModelInferenceRow[]
  error?: string
  detail?: string
}

function localDateForCity(city: City) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: city.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${value('year')}-${value('month')}-${value('day')}`
}

function formatTime(value: string | null) {
  if (!value) return '--:--'
  const match = value.match(/(\d{2}):(\d{2})(?::\d{2})?$/)
  return match ? `${match[1]}:${match[2]}` : value
}

function formatTrigger(value: string) {
  if (value.includes('SPECI')) return 'SPECI'
  if (value.includes('TAF')) return value.includes('COR') || value.includes('AMD') ? 'TAF 修正' : 'TAF'
  if (value.includes('COR')) return 'METAR 修正'
  return 'METAR'
}

function routeLabel(value: ModelInferenceRow['predictionRoute']) {
  if (value === 'metar') return 'METAR 主路'
  if (value === 'taf_metar_fusion') return 'TAF＋METAR 主路'
  return '模型路由未知'
}

function temp(value: number | null | undefined, digits = 1) {
  return typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(digits)}°C` : '--'
}

export function MobileWeatherModelDialog({ city, onClose }: { city: City | null; onClose: () => void }) {
  const [selectedDate, setSelectedDate] = useState('')
  const [rows, setRows] = useState<ModelInferenceRow[]>([])
  const [configured, setConfigured] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!city) return
    setSelectedDate(localDateForCity(city))
    setRows([])
    setError(null)
  }, [city])

  const load = useCallback(async () => {
    if (!city || !selectedDate) return
    setLoading(true)
    setError(null)
    try {
      const query = new URLSearchParams({ cityId: String(city.id), date: selectedDate, _: String(Date.now()) })
      const response = await fetch(`/api/weather-analysis/model-inferences?${query.toString()}`, { cache: 'no-store' })
      const payload = (await response.json()) as ModelInferenceResponse
      if (!response.ok || !payload.success) throw new Error(payload.detail || payload.error || '模型推理记录加载失败')
      setConfigured(payload.configured !== false)
      setRows(payload.rows ?? [])
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '模型推理记录加载失败')
    } finally {
      setLoading(false)
    }
  }, [city, selectedDate])

  useEffect(() => {
    if (!city || !selectedDate) return
    void load()
    const isToday = selectedDate === localDateForCity(city)
    if (!isToday) return
    const timer = window.setInterval(() => void load(), 30_000)
    return () => window.clearInterval(timer)
  }, [city, load, selectedDate])

  const successfulRows = useMemo(
    () => rows.filter((row): row is ModelInferenceRow & { predictedTmaxC: number } => row.status === 'succeeded' && typeof row.predictedTmaxC === 'number'),
    [rows],
  )
  const latest = successfulRows[0] ?? null
  const previous = successfulRows[1] ?? null
  const delta = latest && previous ? latest.predictedTmaxC - previous.predictedTmaxC : null
  const quality = getWeatherModelQuality(city?.airportCode)
  const routeWindows = getWeatherModelProductionRouteWindows(city?.airportCode)
  const currentHourMae = latest && quality ? quality.hourlyMaeC[latest.localHour] ?? null : null
  const riskMessages = quality
    ? [
        currentHourMae != null && currentHourMae >= 1 ? `当前时次历史 MAE ${currentHourMae.toFixed(2)}°C，误差偏高` : null,
        quality.p95AbsErrorC >= 2 ? `约 5% 的冻结回测误差超过 ${quality.p95AbsErrorC.toFixed(2)}°C` : null,
        quality.maxAbsErrorC >= 8 ? `历史极端误差达到 ${quality.maxAbsErrorC.toFixed(1)}°C` : null,
        city?.airportCode === 'ZGSZ' ? '深圳 07 点融合路线存在年度漂移风险' : null,
        city?.airportCode === 'RKSI' ? '首尔 12 点融合路线存在年度漂移风险' : null,
      ].filter((message): message is string => Boolean(message))
    : []

  if (!city) return null

  return (
    <div
      className="fixed inset-0 z-[120] flex items-end bg-slate-950/45 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`${city.nameCn}模型推理`}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-slate-50 shadow-2xl">
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-slate-300" />
        <header className="flex items-center gap-2 border-b border-slate-200 bg-white px-3 py-3">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700">
            <BrainCircuit size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h2 className="truncate text-sm font-black text-slate-950">{city.nameCn}模型推理</h2>
              <span className="font-mono text-[11px] font-bold text-slate-500">{city.airportCode}</span>
            </div>
            <div className="text-[10px] text-slate-400">实时触发记录与 2025 冻结回测指标</div>
          </div>
          <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 disabled:opacity-50" aria-label="刷新模型推理">
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
          <button type="button" onClick={onClose} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500" aria-label="关闭">
            <X size={16} />
          </button>
        </header>

        <div className="overflow-y-auto overscroll-contain px-3 pb-[max(20px,env(safe-area-inset-bottom))] pt-3">
          <label className="mb-3 flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
            <CalendarDays size={15} className="text-slate-400" />
            <span className="text-xs font-semibold text-slate-500">推理日期</span>
            <input type="date" value={selectedDate} max={localDateForCity(city)} onChange={(event) => setSelectedDate(event.target.value)} className="ml-auto bg-transparent font-mono text-xs font-bold text-slate-800 outline-none" />
          </label>

          {!configured ? (
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500">该机场尚未配置生产模型。</div>
          ) : error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-3 text-sm text-rose-700">{error}</div>
          ) : loading && !rows.length ? (
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500">正在加载推理记录…</div>
          ) : latest ? (
            <>
              <section className="overflow-hidden rounded-xl border border-violet-200 bg-white shadow-sm">
                <div className="bg-gradient-to-br from-violet-50 via-white to-pink-50 px-4 py-4">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-violet-600">当前最高温预测</div>
                  <div className="mt-1 flex items-end justify-between gap-3">
                    <div className="font-mono text-4xl font-black leading-none text-slate-950">{temp(latest.predictedTmaxC)}</div>
                    {delta != null ? <div className={`font-mono text-xs font-bold ${Math.abs(delta) < 0.05 ? 'text-slate-400' : delta > 0 ? 'text-rose-600' : 'text-sky-600'}`}>较上次 {delta >= 0 ? '+' : ''}{delta.toFixed(1)}°C</div> : null}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5 text-[10px] font-bold">
                    <span className="rounded bg-slate-900 px-2 py-1 text-white">{String(latest.localHour).padStart(2, '0')}点模型</span>
                    <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-1 text-emerald-700"><Route size={11} />{routeLabel(latest.predictionRoute)}</span>
                    <span className="rounded bg-pink-100 px-2 py-1 text-pink-700">{formatTrigger(latest.triggerType)} 触发</span>
                    <span className="rounded bg-slate-100 px-2 py-1 font-mono text-slate-600">{formatTime(latest.triggerAtLocal)}</span>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                    <span className={`rounded-lg border-2 px-2 py-1.5 text-violet-700 ${latest.predictionRoute === 'taf_metar_fusion' ? 'border-violet-500 bg-violet-50 shadow-sm' : 'border-slate-200 bg-white'}`}>
                      <span className="block text-[9px] font-bold">T+M · {latest.predictionRoute === 'taf_metar_fusion' ? '当前采用' : '旁路观察'}</span>
                      <b className="font-mono text-base text-slate-900">{temp(latest.fusionPredictionC ?? (latest.predictionRoute === 'taf_metar_fusion' ? latest.predictedTmaxC : null))}</b>
                    </span>
                    <span className={`rounded-lg border-2 px-2 py-1.5 text-emerald-700 ${latest.predictionRoute === 'metar' ? 'border-emerald-500 bg-emerald-50 shadow-sm' : 'border-slate-200 bg-white'}`}>
                      <span className="block text-[9px] font-bold">M · {latest.predictionRoute === 'metar' ? '当前采用' : '旁路观察'}</span>
                      <b className="font-mono text-base text-slate-900">{temp(latest.metarPredictionC ?? (latest.predictionRoute === 'metar' ? latest.predictedTmaxC : null))}</b>
                    </span>
                  </div>
                  <div className="mt-2 text-[11px] text-slate-500">截至触发时实况最高：<b className="font-mono text-slate-800">{temp(latest.maxTemperatureSoFarC)}</b></div>
                </div>
                <div className="grid grid-cols-3 divide-x divide-slate-100 border-t border-slate-100 text-center">
                  <div className="px-1 py-2.5"><div className="text-[9px] text-slate-400">当前时次 MAE</div><div className="mt-0.5 font-mono text-sm font-black text-slate-900">{currentHourMae == null ? '--' : `${currentHourMae.toFixed(2)}°`}</div></div>
                  <div className="px-1 py-2.5"><div className="text-[9px] text-slate-400">全时次 MAE</div><div className="mt-0.5 font-mono text-sm font-black text-slate-900">{quality ? `${quality.overallMaeC.toFixed(2)}°` : '--'}</div></div>
                  <div className="px-1 py-2.5"><div className="text-[9px] text-slate-400">P95 误差</div><div className="mt-0.5 font-mono text-sm font-black text-slate-900">{quality ? `${quality.p95AbsErrorC.toFixed(2)}°` : '--'}</div></div>
                </div>
                {routeWindows.length ? (
                  <div className="border-t border-violet-100 bg-violet-50/50 px-3 py-2">
                    <div className="mb-1 text-[10px] font-bold text-violet-700">生产主路时段（当地时间）</div>
                    <div className="flex flex-wrap gap-1 text-[10px] font-bold">
                      {routeWindows.map((window) => (
                        <span key={`${window.startHour}-${window.endHour}-${window.route}`} className={`rounded px-1.5 py-1 ${window.route === 'metar' ? 'bg-sky-100 text-sky-700' : 'bg-emerald-100 text-emerald-700'}`}>
                          {String(window.startHour).padStart(2, '0')}:00–{String(window.endHour).padStart(2, '0')}:59 {window.route === 'metar' ? 'M' : 'T+M'}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
              </section>

              {riskMessages.length ? (
                <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] leading-5 text-amber-900">
                  <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-600" />
                  <div><b>误差提示：</b>{riskMessages.join('；')}。模型仅作为交易辅助信号。</div>
                </div>
              ) : null}

              <section className="mt-3">
                <div className="mb-2 flex items-center justify-between px-0.5">
                  <h3 className="text-xs font-black text-slate-800">当日推理历史</h3>
                  <span className="text-[10px] text-slate-400">{successfulRows.length} 次成功推理</span>
                </div>
                  <div className="space-y-2">
                    {successfulRows.map((row, index) => (
                      <div key={row.id} className={`grid grid-cols-[58px_minmax(0,1fr)] items-stretch overflow-hidden rounded-xl border bg-white ${index === 0 ? 'border-violet-300 ring-1 ring-violet-100' : 'border-slate-200'}`}>
                        <div className="flex items-center justify-center border-r border-slate-100 bg-slate-50 px-2 font-mono text-sm font-black text-slate-600">
                          {formatTime(row.triggerAtLocal)}
                        </div>
                        <div className="grid grid-cols-2 divide-x divide-slate-100">
                          <div className={`px-2.5 py-2 ${row.predictionRoute === 'taf_metar_fusion' ? 'bg-violet-50' : 'bg-white'}`}>
                            <div className="flex items-center gap-1 text-[9px] font-bold text-violet-700">
                              <span>T+M</span>{row.predictionRoute === 'taf_metar_fusion' ? <span className="rounded bg-violet-600 px-1 py-0.5 text-[8px] text-white">主路</span> : null}
                            </div>
                            <div className="mt-0.5 font-mono text-base font-black text-slate-950">{temp(row.fusionPredictionC ?? (row.predictionRoute === 'taf_metar_fusion' ? row.predictedTmaxC : null))}</div>
                          </div>
                          <div className={`px-2.5 py-2 ${row.predictionRoute === 'metar' ? 'bg-emerald-50' : 'bg-white'}`}>
                            <div className="flex items-center gap-1 text-[9px] font-bold text-emerald-700">
                              <span>M</span>{row.predictionRoute === 'metar' ? <span className="rounded bg-emerald-600 px-1 py-0.5 text-[8px] text-white">主路</span> : null}
                            </div>
                            <div className="mt-0.5 font-mono text-base font-black text-slate-950">{temp(row.metarPredictionC ?? (row.predictionRoute === 'metar' ? row.predictedTmaxC : null))}</div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
              </section>
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-8 text-center">
              <BrainCircuit size={28} className="mx-auto text-slate-300" />
              <div className="mt-2 text-sm font-bold text-slate-700">该日期暂无推理记录</div>
              <div className="mt-1 text-xs leading-5 text-slate-400">生产时段内的新 METAR、SPECI 或 TAF 到达后会自动生成记录。</div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
