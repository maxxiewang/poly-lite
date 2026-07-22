'use client'

import { type MouseEvent as ReactMouseEvent, type ReactNode, useRef, useState } from 'react'
import { Brain, RefreshCw, X } from 'lucide-react'

import type { City } from '@/app/weatherlist/types'
import type { NwpPanelData } from '@/app/weather-analysis/components/NwpAnalysisPanel'
import type { WeatherMarketDecisionResult as DecisionResult, WeatherMarketLine } from '@/services/weather-analysis/weather-market-decision-types'

type MetarInput = {
  observed_at_utc: string
  observed_at_local: string
  temp_c: number | null
  dewpoint_c: number | null
  spread_c: number | null
  raw_text: string
}

type TafInput = {
  issue_at_utc: string
  issue_at_local: string
  valid_from_local: string | null
  valid_to_local: string | null
  raw_text: string
}

type InteractionLog = {
  id: number
  modelName: string | null
  parsedJson: string | null
  createdAt: string
}

type HistoryState = {
  logs: InteractionLog[]
  loading: boolean
  error: string | null
  selectedLogId: number | null
}

const EMPTY_HISTORY: HistoryState = { logs: [], loading: false, error: null, selectedLogId: null }

function parseRecord(value: string | null | undefined) {
  if (!value) return null
  try {
    const parsed = JSON.parse(value) as unknown
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
  } catch {
    return null
  }
}

function numberOrNull(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function stringValue(value: unknown) {
  return typeof value === 'string' ? value : ''
}

function stringList(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : []
}

function parseDecision(log: InteractionLog | null): DecisionResult | null {
  const parsed = parseRecord(log?.parsedJson)
  if (!parsed) return null
  const weather = typeof parsed.weatherView === 'object' && parsed.weatherView !== null && !Array.isArray(parsed.weatherView) ? parsed.weatherView as Record<string, unknown> : null
  const market = typeof parsed.marketView === 'object' && parsed.marketView !== null && !Array.isArray(parsed.marketView) ? parsed.marketView as Record<string, unknown> : null
  const decision = typeof parsed.decision === 'object' && parsed.decision !== null && !Array.isArray(parsed.decision) ? parsed.decision as Record<string, unknown> : null
  if (!weather || !market || !decision) return null
  const range = Array.isArray(weather.expectedPeakRangeC) ? weather.expectedPeakRangeC : []
  const opportunity = typeof market.opportunity === 'object' && market.opportunity !== null && !Array.isArray(market.opportunity) ? market.opportunity as Record<string, unknown> : null
  const counts = typeof parsed.inputCounts === 'object' && parsed.inputCounts !== null && !Array.isArray(parsed.inputCounts) ? parsed.inputCounts as Record<string, unknown> : null
  const side = opportunity?.side
  const action = decision.action
  const confidence = decision.confidence
  return {
    weatherView: {
      summary: stringValue(weather.summary),
      expectedPeakRangeC: [numberOrNull(range[0]), numberOrNull(range[1])],
      likelyBuckets: stringList(weather.likelyBuckets),
      keyEvidence: stringList(weather.keyEvidence),
      mainUncertainties: stringList(weather.mainUncertainties),
    },
    marketView: {
      summary: stringValue(market.summary),
      opportunity: opportunity && (side === 'YES' || side === 'NO') ? {
        bucket: stringValue(opportunity.bucket),
        side,
        buyPriceCents: numberOrNull(opportunity.buyPriceCents),
        reason: stringValue(opportunity.reason),
      } : null,
    },
    decision: {
      action: action === 'TRADE' || action === 'WATCH' || action === 'NO_TRADE' ? action : 'NO_TRADE',
      confidence: confidence === 'high' || confidence === 'medium' || confidence === 'low' ? confidence : 'low',
      reason: stringValue(decision.reason),
      recheckWhen: stringValue(decision.recheckWhen),
    },
    analyzedAt: stringValue(parsed.analyzedAt) || log?.createdAt || '',
    modelName: stringValue(parsed.modelName) || log?.modelName || '--',
    source: parsed.source === 'llm' ? 'llm' : 'fallback',
    inputCounts: {
      metar: numberOrNull(counts?.metar) ?? 0,
      taf: numberOrNull(counts?.taf) ?? 0,
      nwp: numberOrNull(counts?.nwp) ?? 0,
      market: numberOrNull(counts?.market) ?? 0,
    },
  }
}

function formatTemp(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(1)}°C` : '--'
}

function formatLogTime(value: string) {
  const date = new Date(value.includes('T') ? value : value.replace(' ', 'T'))
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

function DecisionDialog({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const [position, setPosition] = useState({ x: 220, y: 150 })
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null)
  function startDrag(event: ReactMouseEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    dragRef.current = { startX: event.clientX, startY: event.clientY, originX: position.x, originY: position.y }
    const onMove = (moveEvent: MouseEvent) => {
      const drag = dragRef.current
      if (!drag) return
      setPosition({ x: Math.max(8, drag.originX + moveEvent.clientX - drag.startX), y: Math.max(8, drag.originY + moveEvent.clientY - drag.startY) })
    }
    const onUp = () => {
      dragRef.current = null
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }
  return (
    <div className="fixed z-[120] max-h-[78vh] w-[860px] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl" style={{ left: position.x, top: position.y }}>
      <div onMouseDown={startDrag} className="flex cursor-move items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
        <div>
          <div className="text-sm font-bold text-slate-950">机场天气盘口决策 T3</div>
          <div className="mt-0.5 text-xs font-semibold text-slate-500">METAR + TAF + NWP逐小时路径 + 页面 YES/NO 买价</div>
        </div>
        <button type="button" onMouseDown={(event) => event.stopPropagation()} onClick={onClose} className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50" title="关闭">
          <X size={15} />
        </button>
      </div>
      <div className="max-h-[calc(78vh-56px)] overflow-auto p-4">{children}</div>
    </div>
  )
}

export function WeatherMarketDecisionFeature({ city, metarRows, tafRows, nwpData, marketLines }: {
  city: City
  metarRows: MetarInput[]
  tafRows: TafInput[]
  nwpData: NwpPanelData | null
  marketLines: WeatherMarketLine[]
}) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [generated, setGenerated] = useState<DecisionResult | null>(null)
  const [history, setHistory] = useState<HistoryState>(EMPTY_HISTORY)

  async function loadHistory(selectLatest = false) {
    setHistory((current) => ({ ...current, loading: true, error: null }))
    try {
      const params = new URLSearchParams({ cityId: String(city.id), templateKey: 'weather_market_decision', templateVersion: 'template-3', limit: '30' })
      const response = await fetch(`/api/weather-analysis/llm-interactions?${params.toString()}`, { cache: 'no-store' })
      const payload = await response.json() as { success: boolean; logs?: InteractionLog[]; error?: string; detail?: string }
      if (!response.ok || !payload.success) throw new Error(payload.detail || payload.error || '无法加载 T3 历史')
      const logs = (payload.logs ?? []).filter((log) => Boolean(log.parsedJson))
      setHistory((current) => ({
        logs,
        loading: false,
        error: null,
        selectedLogId: selectLatest ? logs[0]?.id ?? null : current.selectedLogId && logs.some((log) => log.id === current.selectedLogId) ? current.selectedLogId : logs[0]?.id ?? null,
      }))
    } catch (historyError) {
      setHistory((current) => ({ ...current, loading: false, error: historyError instanceof Error ? historyError.message : '无法加载 T3 历史' }))
    }
  }

  async function openDialog() {
    setOpen(true)
    if (!history.loading) await loadHistory(true)
  }

  async function requestDecision() {
    if (loading) return
    setOpen(true)
    setLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/weather-analysis/market-decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cityId: city.id,
          metarRows: metarRows.map((row) => ({ observedAtUtc: row.observed_at_utc, observedAtLocal: row.observed_at_local, temperatureC: row.temp_c, dewpointC: row.dewpoint_c, spreadC: row.spread_c, rawText: row.raw_text })),
          tafRows: tafRows.map((row) => ({ issueAtUtc: row.issue_at_utc, issueAtLocal: row.issue_at_local, validFromLocal: row.valid_from_local, validToLocal: row.valid_to_local, rawText: row.raw_text })),
          nwpModels: (nwpData?.models ?? []).map((model) => ({
            label: model.modelLabel,
            freshness: model.freshness.status,
            hourly: model.hourly.filter((point) => !nwpData?.localDate || point.time.startsWith(nwpData.localDate)).map((point) => ({ localTime: point.time, temperatureC: point.temperature_2m })),
          })),
          marketLines,
        }),
      })
      const payload = await response.json() as { success: boolean; data?: DecisionResult; error?: string; detail?: string }
      if (!response.ok || !payload.success || !payload.data) throw new Error(payload.detail || payload.error || 'T3 决策失败')
      setGenerated(payload.data)
      await loadHistory(true)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'T3 决策失败')
    } finally {
      setLoading(false)
    }
  }

  const selectedLog = history.logs.find((log) => log.id === history.selectedLogId) ?? history.logs[0] ?? null
  const result = parseDecision(selectedLog) ?? generated
  const actionLabel = result?.decision.action === 'TRADE' ? '交易' : result?.decision.action === 'WATCH' ? '观察' : '不交易'

  return (
    <>
      <button type="button" onClick={() => void openDialog()} disabled={!city.airportCode} className="inline-flex h-8 items-center gap-1.5 rounded border border-slate-200 px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50" title="T3：机场天气与页面盘口独立决策">
        <Brain size={15} className={history.loading || loading ? 'animate-pulse text-emerald-600' : ''} />
        {history.loading ? 'T3历史' : 'T3决策'}
      </button>
      {open ? (
        <DecisionDialog onClose={() => setOpen(false)}>
          <div className="space-y-3 text-sm text-slate-700">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-100 bg-slate-50 px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-500">版本</span>
                <select value={selectedLog?.id ?? ''} onChange={(event) => setHistory((current) => ({ ...current, selectedLogId: Number(event.target.value) || null }))} disabled={history.loading || !history.logs.length} className="h-8 min-w-[220px] rounded border border-slate-200 bg-white px-2 text-xs font-semibold">
                  {history.logs.length ? history.logs.map((log) => <option key={log.id} value={log.id}>{formatLogTime(log.createdAt)} · {log.modelName || '--'}</option>) : <option value="">暂无历史版本</option>}
                </select>
              </div>
              <button type="button" onClick={() => void requestDecision()} disabled={loading || !city.airportCode} className="inline-flex h-8 items-center gap-1.5 rounded border border-emerald-200 bg-white px-2.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50">
                <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />{loading ? '请求中' : '重新请求'}
              </button>
            </div>
            {history.error ? <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">{history.error}</div> : null}
            {error ? <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2">{error}</div> : null}
            {!result ? <div className="rounded border border-dashed border-slate-200 bg-slate-50 px-3 py-6 text-center text-slate-500">暂无 T3 决策。点击“重新请求”分析当前机场天气与盘口。</div> : (
              <>
                <div className="grid gap-2 md:grid-cols-3">
                  <div className={`rounded px-3 py-3 ${result.decision.action === 'TRADE' ? 'bg-emerald-50' : result.decision.action === 'WATCH' ? 'bg-amber-50' : 'bg-slate-100'}`}><div className="text-[11px] font-bold uppercase text-slate-500">决策</div><div className="mt-1 text-xl font-black text-slate-950">{actionLabel}</div></div>
                  <div className="rounded bg-sky-50 px-3 py-3"><div className="text-[11px] font-bold uppercase text-sky-700">最高温合理区间</div><div className="mt-1 text-lg font-bold text-slate-950">{formatTemp(result.weatherView.expectedPeakRangeC[0])} – {formatTemp(result.weatherView.expectedPeakRangeC[1])}</div></div>
                  <div className="rounded bg-violet-50 px-3 py-3"><div className="text-[11px] font-bold uppercase text-violet-700">最可能档位</div><div className="mt-1 text-lg font-bold text-slate-950">{result.weatherView.likelyBuckets.join(' / ') || '--'}</div></div>
                </div>
                <div className="rounded border border-slate-100 bg-white px-3 py-3"><div className="flex gap-2"><span className="rounded bg-slate-900 px-2 py-0.5 text-xs font-bold text-white">置信度 {result.decision.confidence}</span><span className="text-xs text-slate-400">{result.modelName}</span></div><div className="mt-2 text-base font-semibold leading-7 text-slate-950">{result.decision.reason || result.weatherView.summary || '--'}</div>{result.weatherView.summary && result.weatherView.summary !== result.decision.reason ? <div className="mt-1 leading-6 text-slate-600">{result.weatherView.summary}</div> : null}</div>
                <div className="rounded border border-emerald-100 bg-emerald-50/50 px-3 py-3"><div className="text-[11px] font-bold uppercase text-emerald-700">盘口判断</div><div className="mt-1 leading-6">{result.marketView.summary || '--'}</div><div className="mt-2 rounded bg-white px-3 py-2">{result.marketView.opportunity ? <div className="flex flex-wrap items-center gap-2"><span className="font-bold text-slate-950">{result.marketView.opportunity.bucket}</span><span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">Buy {result.marketView.opportunity.side}</span><span className="font-mono font-bold">{result.marketView.opportunity.buyPriceCents != null ? `${result.marketView.opportunity.buyPriceCents}¢` : '--'}</span><span className="text-xs">{result.marketView.opportunity.reason}</span></div> : <div className="font-semibold text-slate-600">没有合适盘口</div>}</div></div>
                <div className="grid gap-2 md:grid-cols-2"><div className="rounded border border-slate-100 px-3 py-3"><div className="mb-1 text-[11px] font-bold uppercase text-emerald-700">关键依据</div>{result.weatherView.keyEvidence.length ? result.weatherView.keyEvidence.map((item, index) => <div key={`${item}-${index}`} className="text-xs leading-6">{item}</div>) : '--'}</div><div className="rounded border border-slate-100 px-3 py-3"><div className="mb-1 text-[11px] font-bold uppercase text-amber-700">主要不确定性</div>{result.weatherView.mainUncertainties.length ? result.weatherView.mainUncertainties.map((item, index) => <div key={`${item}-${index}`} className="text-xs leading-6">{item}</div>) : '--'}</div></div>
                {result.decision.recheckWhen ? <div className="rounded bg-slate-50 px-3 py-2 text-xs font-semibold">重新检查：{result.decision.recheckWhen}</div> : null}
                <div className="text-[11px] text-slate-400">本次输入：METAR {result.inputCounts.metar} · TAF {result.inputCounts.taf} · NWP {result.inputCounts.nwp} · 盘口 {result.inputCounts.market}</div>
              </>
            )}
          </div>
        </DecisionDialog>
      ) : null}
    </>
  )
}
