'use client'

import { type MouseEvent as ReactMouseEvent, useRef, useState } from 'react'
import { Braces, Brain, Check, Copy, RefreshCw, X } from 'lucide-react'

import type { City } from '@/app/weatherlist/types'
import type { NwpPanelData } from '@/app/weather-analysis/components/NwpAnalysisPanel'
import type { WeatherMarketDecisionResult, WeatherMarketLine } from '@/services/weather-analysis/weather-market-decision-types'

type MetarInput = {
  raw_text: string
}

type TafInput = {
  raw_text: string
}

type InteractionLog = {
  id: number
  createdAt: string
  modelName: string | null
  parsedJson: string | null
  responseText: string | null
  messagesJson: string | null
  status: 'success' | 'error' | 'skipped'
  error: string | null
}

type HistoryState = {
  logs: InteractionLog[]
  loading: boolean
  error: string | null
  selectedLogId: number | null
}

const EMPTY_HISTORY: HistoryState = { logs: [], loading: false, error: null, selectedLogId: null }

type DecisionVariant = 'deepseek' | 'gemini'

const DECISION_VARIANTS: Record<DecisionVariant, {
  label: string
  buttonLabel: string
  endpoint: string
  templateKey: string
  templateVersion: string
}> = {
  deepseek: {
    label: 'DeepSeek T3',
    buttonLabel: 'T3决策',
    endpoint: '/api/weather-analysis/market-decision',
    templateKey: 'weather_market_decision',
    templateVersion: 'template-4',
  },
  gemini: {
    label: 'Gemini T4',
    buttonLabel: 'Gemini T4',
    endpoint: '/api/weather-analysis/gemini-market-decision',
    templateKey: 'weather_market_gemini_decision',
    templateVersion: 'template-5-gemini-t4',
  },
}

function actionLabel(action: WeatherMarketDecisionResult['decision']['action']) {
  if (action === 'TRADE') return '交易'
  if (action === 'WATCH') return '观察'
  return '不交易'
}

function actionClass(action: WeatherMarketDecisionResult['decision']['action']) {
  if (action === 'TRADE') return 'bg-emerald-100 text-emerald-800'
  if (action === 'WATCH') return 'bg-amber-100 text-amber-800'
  return 'bg-slate-100 text-slate-700'
}

function formatLogTime(value: string) {
  const date = new Date(value.includes('T') ? value : value.replace(' ', 'T'))
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

function textList(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : []
}

function parseLogResult(log: InteractionLog | null): WeatherMarketDecisionResult | null {
  if (!log?.parsedJson) return null
  try {
    const parsed = JSON.parse(log.parsedJson) as unknown
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
    const value = parsed as Record<string, unknown>
    const decision = typeof value.decision === 'object' && value.decision !== null && !Array.isArray(value.decision) ? value.decision as Record<string, unknown> : null
    const trade = typeof value.trade === 'object' && value.trade !== null && !Array.isArray(value.trade) ? value.trade as Record<string, unknown> : null
    const analysis = typeof value.analysis === 'object' && value.analysis !== null && !Array.isArray(value.analysis) ? value.analysis as Record<string, unknown> : null
    const investmentCase = typeof value.investmentCase === 'object' && value.investmentCase !== null && !Array.isArray(value.investmentCase) ? value.investmentCase as Record<string, unknown> : null
    const range = Array.isArray(analysis?.expectedPeakRangeC) ? analysis.expectedPeakRangeC : []
    const probabilityRange = Array.isArray(investmentCase?.estimatedProbabilityRangePct) ? investmentCase.estimatedProbabilityRangePct : []
    const edgeRange = Array.isArray(investmentCase?.edgeRangePct) ? investmentCase.edgeRangePct : []
    if (!decision || !['TRADE', 'WATCH', 'NO_TRADE'].includes(String(decision.action))) return null
    return {
      analysis: {
        weatherSummary: typeof analysis?.weatherSummary === 'string' ? analysis.weatherSummary : '',
        expectedPeakRangeC: [typeof range[0] === 'number' && Number.isFinite(range[0]) ? range[0] : null, typeof range[1] === 'number' && Number.isFinite(range[1]) ? range[1] : null],
        likelyBuckets: textList(analysis?.likelyBuckets),
        marketSummary: typeof analysis?.marketSummary === 'string' ? analysis.marketSummary : '',
        keyEvidence: textList(analysis?.keyEvidence),
        risks: textList(analysis?.risks),
      },
      investmentCase: {
        opportunityClass: ['HIGH_PROBABILITY', 'INFORMATION_EDGE', 'ASYMMETRIC_VALUE', 'CONDITIONAL_SETUP'].includes(String(investmentCase?.opportunityClass))
          ? investmentCase?.opportunityClass as NonNullable<WeatherMarketDecisionResult['investmentCase']>['opportunityClass']
          : 'NONE',
        thesisType: ['CONSENSUS_CONFIRMATION', 'OBSERVATION_EDGE', 'FORECAST_DIVERGENCE', 'PRICE_ASYMMETRY', 'TRIGGER_SETUP'].includes(String(investmentCase?.thesisType))
          ? investmentCase?.thesisType as NonNullable<WeatherMarketDecisionResult['investmentCase']>['thesisType']
          : 'NONE',
        bucket: typeof investmentCase?.bucket === 'string' ? investmentCase.bucket : '',
        side: investmentCase?.side === 'YES' || investmentCase?.side === 'NO' ? investmentCase.side : null,
        estimatedProbabilityRangePct: [typeof probabilityRange[0] === 'number' ? probabilityRange[0] : null, typeof probabilityRange[1] === 'number' ? probabilityRange[1] : null],
        executablePriceCents: typeof investmentCase?.executablePriceCents === 'number' ? investmentCase.executablePriceCents : null,
        edgeRangePct: [typeof edgeRange[0] === 'number' ? edgeRange[0] : null, typeof edgeRange[1] === 'number' ? edgeRange[1] : null],
        whyNow: typeof investmentCase?.whyNow === 'string' ? investmentCase.whyNow : '',
        catalyst: typeof investmentCase?.catalyst === 'string' ? investmentCase.catalyst : '',
        invalidation: typeof investmentCase?.invalidation === 'string' ? investmentCase.invalidation : '',
      },
      decision: {
        action: decision.action as WeatherMarketDecisionResult['decision']['action'],
        confidence: ['high', 'medium', 'low'].includes(String(decision.confidence)) ? decision.confidence as WeatherMarketDecisionResult['decision']['confidence'] : 'low',
        summary: typeof decision.summary === 'string' ? decision.summary : typeof decision.reason === 'string' ? decision.reason : '',
        recheckWhen: typeof decision.recheckWhen === 'string' ? decision.recheckWhen : '',
      },
      trade: trade && (trade.side === 'YES' || trade.side === 'NO') ? {
        bucket: typeof trade.bucket === 'string' ? trade.bucket : '',
        side: trade.side,
        buyPriceCents: typeof trade.buyPriceCents === 'number' && Number.isFinite(trade.buyPriceCents) ? trade.buyPriceCents : null,
        reason: typeof trade.reason === 'string' ? trade.reason : '',
      } : null,
      analyzedAt: typeof value.analyzedAt === 'string' ? value.analyzedAt : log.createdAt,
      modelName: typeof value.modelName === 'string' ? value.modelName : log.modelName || '--',
      source: value.source === 'llm' ? 'llm' : 'fallback',
      inputCounts: { metar: 0, taf: 0, nwp: 0, market: 0 },
    }
  } catch {
    return null
  }
}

export function WeatherMarketDecisionFeature({ city, metarRows, tafRows, nwpData, marketLines, variant = 'deepseek' }: {
  city: City
  metarRows: MetarInput[]
  tafRows: TafInput[]
  nwpData: NwpPanelData | null
  marketLines: WeatherMarketLine[]
  variant?: DecisionVariant
}) {
  const variantConfig = DECISION_VARIANTS[variant]
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [generated, setGenerated] = useState<WeatherMarketDecisionResult | null>(null)
  const [history, setHistory] = useState<HistoryState>(EMPTY_HISTORY)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle')
  const [showMetadata, setShowMetadata] = useState(false)
  const [dialogPosition, setDialogPosition] = useState({ x: 140, y: 80 })
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null)

  async function loadHistory(selectLatest = false) {
    setHistory((current) => ({ ...current, loading: true, error: null }))
    try {
      const params = new URLSearchParams({ cityId: String(city.id), templateKey: variantConfig.templateKey, templateVersion: variantConfig.templateVersion, limit: '30' })
      const response = await fetch(`/api/weather-analysis/llm-interactions?${params.toString()}`, { cache: 'no-store' })
      const payload = await response.json() as { success: boolean; logs?: InteractionLog[]; error?: string; detail?: string }
      if (!response.ok || !payload.success) throw new Error(payload.detail || payload.error || `无法加载 ${variantConfig.label} 历史`)
      const logs = payload.logs ?? []
      setHistory((current) => ({
        logs,
        loading: false,
        error: null,
        selectedLogId: selectLatest ? logs[0]?.id ?? null : current.selectedLogId && logs.some((log) => log.id === current.selectedLogId) ? current.selectedLogId : logs[0]?.id ?? null,
      }))
    } catch (historyError) {
      setHistory((current) => ({ ...current, loading: false, error: historyError instanceof Error ? historyError.message : `无法加载 ${variantConfig.label} 历史` }))
    }
  }

  async function openDialog() {
    setOpen(true)
    await loadHistory()
  }

  async function requestDecision() {
    if (loading || !city.airportCode) return
    setOpen(true)
    setLoading(true)
    setError(null)
    try {
      const response = await fetch(variantConfig.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cityId: city.id,
          metarRaw: metarRows.map((row) => row.raw_text),
          tafRaw: tafRows.map((row) => row.raw_text),
          nwpData: (nwpData?.models ?? []).map((model) => ({
            label: model.modelLabel,
            freshness: model.freshness.status,
            hourly: model.hourly.filter((point) => !nwpData?.localDate || point.time.startsWith(nwpData.localDate)).map((point) => ({ localTime: point.time, temperatureC: point.temperature_2m })),
          })),
          marketLines,
        }),
      })
      const payload = await response.json() as { success: boolean; data?: WeatherMarketDecisionResult; error?: string; detail?: string }
      if (!response.ok || !payload.success || !payload.data) throw new Error(payload.detail || payload.error || `${variantConfig.label} 决策失败`)
      setGenerated(payload.data)
      await loadHistory(true)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : `${variantConfig.label} 决策失败`)
    } finally {
      setLoading(false)
    }
  }

  async function copyMessages() {
    if (!selectedLog?.messagesJson) return
    try {
      await navigator.clipboard.writeText(selectedLog.messagesJson)
      setCopyState('copied')
      window.setTimeout(() => setCopyState('idle'), 1800)
    } catch {
      setCopyState('error')
    }
  }

  function startDialogDrag(event: ReactMouseEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    dragRef.current = { startX: event.clientX, startY: event.clientY, originX: dialogPosition.x, originY: dialogPosition.y }
    const onMove = (moveEvent: MouseEvent) => {
      const drag = dragRef.current
      if (!drag) return
      setDialogPosition({
        x: Math.max(8, drag.originX + moveEvent.clientX - drag.startX),
        y: Math.max(8, drag.originY + moveEvent.clientY - drag.startY),
      })
    }
    const onUp = () => {
      dragRef.current = null
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const selectedLog = history.logs.find((log) => log.id === history.selectedLogId) ?? history.logs[0] ?? null
  const result = parseLogResult(selectedLog) ?? generated
  const showRawResponse = Boolean(selectedLog && (selectedLog.status !== 'success' || result?.source === 'fallback'))
  const modelMetadata = selectedLog?.responseText?.trim() || (result ? JSON.stringify(result, null, 2) : '')

  return (
    <>
      <button type="button" onClick={() => void openDialog()} disabled={!city.airportCode || loading} className="inline-flex h-8 items-center gap-1.5 rounded border border-slate-200 px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50" title={`${variantConfig.label}：天气与盘口决策`}>
        <Brain size={15} className={history.loading || loading ? 'animate-pulse text-emerald-600' : ''} />
        {loading ? `${variantConfig.label}分析中` : variantConfig.buttonLabel}
      </button>
      {open ? (
        <div className="fixed inset-0 z-[120] bg-slate-950/20">
          <div className="fixed w-[min(640px,calc(100vw-32px))] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl" style={{ left: dialogPosition.x, top: dialogPosition.y }}>
            <div onMouseDown={startDialogDrag} className="flex cursor-move items-center justify-between border-b border-slate-200 px-4 py-3"><div className="text-sm font-bold text-slate-950">{variantConfig.label} 盘口决策</div><button type="button" onMouseDown={(event) => event.stopPropagation()} onClick={() => setOpen(false)} className="rounded p-1 text-slate-500 hover:bg-slate-100" title="关闭"><X size={17} /></button></div>
            <div className="max-h-[70vh] space-y-3 overflow-auto p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex flex-wrap items-center gap-2"><span className="text-xs font-bold text-slate-500">版本</span><select value={selectedLog?.id ?? ''} onChange={(event) => { setHistory((current) => ({ ...current, selectedLogId: Number(event.target.value) || null })); setCopyState('idle'); setShowMetadata(false) }} disabled={history.loading || !history.logs.length} className="h-8 min-w-[230px] rounded border border-slate-200 bg-white px-2 text-xs font-semibold">{history.logs.length ? history.logs.map((log) => <option key={log.id} value={log.id}>{formatLogTime(log.createdAt)} · {log.modelName || '--'}</option>) : <option value="">暂无历史版本</option>}</select><button type="button" onClick={() => void copyMessages()} disabled={!selectedLog?.messagesJson} className="inline-flex h-8 items-center gap-1 rounded border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50" title="复制当前版本实际发送给模型的完整 messages_json">{copyState === 'copied' ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />} {copyState === 'copied' ? '已复制' : copyState === 'error' ? '复制失败' : '复制完整请求'}</button><button type="button" onClick={() => setShowMetadata((current) => !current)} disabled={!modelMetadata} className="inline-flex h-8 items-center gap-1 rounded border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><Braces size={14} />{showMetadata ? '收起元信息' : '查看元信息'}</button></div><button type="button" onClick={() => void requestDecision()} disabled={loading} className="inline-flex items-center gap-1.5 rounded border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><RefreshCw size={14} className={loading ? 'animate-spin' : ''} />重新分析</button></div>
              {history.error ? <div className="rounded bg-amber-50 px-3 py-2 text-amber-700">{history.error}</div> : null}
              {loading ? <div className="py-5 text-center text-slate-500">正在分析天气与盘口…</div> : null}
              {error ? <div className="rounded bg-rose-50 px-3 py-2 text-rose-700">{error}</div> : null}
              {!loading && !error && result ? <>
                <div className="flex items-center gap-2"><span className={`rounded px-2 py-1 text-sm font-bold ${actionClass(result.decision.action)}`}>{actionLabel(result.decision.action)}</span><span className="text-xs text-slate-400">置信度：{result.decision.confidence}</span></div>
                <div className="text-base font-semibold leading-7 text-slate-950">{result.decision.summary || '模型未提供说明。'}</div>
                {result.investmentCase && result.investmentCase.opportunityClass !== 'NONE' ? <div className="rounded border border-indigo-200 bg-indigo-50/50 px-3 py-2.5"><div className="font-semibold text-slate-950">{result.investmentCase.opportunityClass} · {result.investmentCase.bucket} {result.investmentCase.side ? `Buy ${result.investmentCase.side}` : ''}</div><div className="mt-1 text-xs leading-5 text-slate-600">逻辑：{result.investmentCase.thesisType}{result.investmentCase.estimatedProbabilityRangePct[0] != null || result.investmentCase.estimatedProbabilityRangePct[1] != null ? ` · 胜率区间 ${result.investmentCase.estimatedProbabilityRangePct[0] ?? '--'}–${result.investmentCase.estimatedProbabilityRangePct[1] ?? '--'}%` : ''}{result.investmentCase.executablePriceCents != null ? ` · 可成交 ${result.investmentCase.executablePriceCents}¢` : ''}{result.investmentCase.edgeRangePct[0] != null || result.investmentCase.edgeRangePct[1] != null ? ` · 优势区间 ${result.investmentCase.edgeRangePct[0] ?? '--'}–${result.investmentCase.edgeRangePct[1] ?? '--'}pp` : ''}</div>{result.investmentCase.whyNow ? <div className="mt-1 text-sm text-slate-700">{result.investmentCase.whyNow}</div> : null}{result.investmentCase.catalyst ? <div className="mt-1 text-xs text-emerald-700">触发：{result.investmentCase.catalyst}</div> : null}{result.investmentCase.invalidation ? <div className="text-xs text-rose-700">失效：{result.investmentCase.invalidation}</div> : null}</div> : null}
                {result.trade ? <div className="rounded border border-slate-200 px-3 py-2.5"><div className="font-semibold text-slate-950">Buy {result.trade.side} · {result.trade.bucket}{result.trade.buyPriceCents != null ? ` · ${result.trade.buyPriceCents}¢` : ''}</div>{result.trade.reason ? <div className="mt-1 text-slate-600">{result.trade.reason}</div> : null}</div> : null}
                {showMetadata && (result.analysis.weatherSummary || result.analysis.expectedPeakRangeC[0] != null || result.analysis.likelyBuckets.length) ? <div className="rounded border border-slate-200 px-3 py-2.5"><div className="mb-1 text-xs font-bold text-slate-500">天气判断</div>{result.analysis.weatherSummary ? <div className="leading-6 text-slate-700">{result.analysis.weatherSummary}</div> : null}<div className="mt-1 text-xs text-slate-600">{result.analysis.expectedPeakRangeC[0] != null || result.analysis.expectedPeakRangeC[1] != null ? `合理最高温：${result.analysis.expectedPeakRangeC[0] ?? '--'}–${result.analysis.expectedPeakRangeC[1] ?? '--'}°C` : ''}{result.analysis.likelyBuckets.length ? `${result.analysis.expectedPeakRangeC[0] != null || result.analysis.expectedPeakRangeC[1] != null ? ' · ' : ''}可能档位：${result.analysis.likelyBuckets.join(' / ')}` : ''}</div></div> : null}
                {showMetadata && result.analysis.marketSummary ? <div className="rounded border border-slate-200 px-3 py-2.5"><div className="mb-1 text-xs font-bold text-slate-500">盘口判断</div><div className="leading-6 text-slate-700">{result.analysis.marketSummary}</div></div> : null}
                {showMetadata && (result.analysis.keyEvidence.length || result.analysis.risks.length) ? <div className="grid gap-2 sm:grid-cols-2"><div className="rounded border border-slate-200 px-3 py-2.5"><div className="mb-1 text-xs font-bold text-slate-500">关键依据</div>{result.analysis.keyEvidence.length ? result.analysis.keyEvidence.map((item, index) => <div key={`${item}-${index}`} className="text-xs leading-5 text-slate-700">• {item}</div>) : <div className="text-xs text-slate-400">--</div>}</div><div className="rounded border border-slate-200 px-3 py-2.5"><div className="mb-1 text-xs font-bold text-slate-500">主要风险</div>{result.analysis.risks.length ? result.analysis.risks.map((item, index) => <div key={`${item}-${index}`} className="text-xs leading-5 text-slate-700">• {item}</div>) : <div className="text-xs text-slate-400">--</div>}</div></div> : null}
                {result.decision.recheckWhen ? <div className="text-xs text-slate-500">复查条件：{result.decision.recheckWhen}</div> : null}
                {showMetadata && modelMetadata ? <div className="rounded border border-slate-200 p-3"><div className="mb-2 text-xs font-bold text-slate-500">模型完整原始返回</div><pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-50 p-2 text-xs leading-5 text-slate-700">{modelMetadata}</pre></div> : null}
              </> : null}
              {!loading && !error && !result ? <div className="text-slate-500">暂无结果。点击“重新分析”获取当前结论。</div> : null}
              {showRawResponse && !showMetadata ? <div className="rounded border border-amber-200 bg-amber-50 p-3"><div className="mb-2 text-xs font-bold text-amber-800">模型原始返回（未能按当前结构解析）</div>{selectedLog?.responseText?.trim() ? <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-white p-2 text-xs leading-5 text-slate-700">{selectedLog.responseText}</pre> : <div className="text-xs text-amber-700">此旧版本未保存模型返回，无法恢复 RAW 数据。{selectedLog?.error ? `服务端记录：${selectedLog.error}` : ''}</div>}</div> : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
