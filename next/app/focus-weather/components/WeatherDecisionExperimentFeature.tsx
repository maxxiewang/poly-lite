'use client'

import { type MouseEvent as ReactMouseEvent, useCallback, useEffect, useRef, useState } from 'react'
import { Beaker, Braces, Check, Copy, Play, X } from 'lucide-react'

import type { City } from '@/app/weatherlist/types'
import type { NwpPanelData } from '@/app/weather-analysis/components/NwpAnalysisPanel'
import type { WeatherMarketDecisionResult, WeatherMarketLine } from '@/services/weather-analysis/weather-market-decision-types'

type MetarInput = { raw_text: string }
type TafInput = { raw_text: string }
type ModelKey = 'deepseek' | 'gemini' | 'gpt_56_sol' | 'claude_opus_46_high' | 'grok_45'
type PromptKey = 'mispricing_v4' | 'investment_v1'

type ExperimentRun = {
  runKey: string
  modelKey: ModelKey
  modelLabel: string
  promptKey: PromptKey
  promptLabel: string
  result: WeatherMarketDecisionResult
  rawResponse: string | null
  requestJson: string
  messagesJson: string
  status: 'success' | 'error' | 'skipped'
  error: string | null
}

type Experiment = {
  runGroup: string
  createdAt: string
  snapshot: Record<string, unknown>
  runs: ExperimentRun[]
}

type ExperimentJob = {
  id: string
  status: 'queued' | 'running' | 'completed' | 'failed'
  error: string | null
  createdAt: string
  startedAt: string | null
  completedAt: string | null
  result?: Experiment | null
}

type HistoryItem = {
  id: number
  runGroup: string | null
  createdAt: string
  modelName: string | null
  provider: string | null
  templateKey: string
  templateVersion: string
  templateVariant: string | null
  status: 'success' | 'error' | 'skipped'
}

type HistoryDetail = HistoryItem & {
  requestJson: string
  messagesJson: string
  responseText: string | null
  parsedJson: string | null
  error: string | null
}

function parseJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback
  try { return JSON.parse(value) as T } catch { return fallback }
}

class NonJsonApiResponseError extends Error {
  constructor(readonly status: number, readonly contentType: string, readonly rawResponse: string) {
    super(`接口返回非 JSON（HTTP ${status}，${contentType || '未知 Content-Type'}）。原始响应已打开，可复制排查。`)
    this.name = 'NonJsonApiResponseError'
  }
}

async function readApiJson<T>(response: Response): Promise<T> {
  const rawResponse = await response.text()
  try {
    return JSON.parse(rawResponse) as T
  } catch {
    throw new NonJsonApiResponseError(response.status, response.headers.get('content-type') || '', rawResponse)
  }
}

function experimentFromHistory(item: HistoryDetail): Experiment {
  const messages = parseJson<Array<{ role?: string; content?: string }>>(item.messagesJson, [])
  const userContent = messages.find((message) => message.role === 'user')?.content
  const snapshot = parseJson<Record<string, unknown>>(userContent ?? null, {})
  const result = parseJson<WeatherMarketDecisionResult | null>(item.parsedJson, null)
  const fallback: WeatherMarketDecisionResult = {
    analysis: { weatherSummary: '', expectedPeakRangeC: [null, null], likelyBuckets: [], marketSummary: '', keyEvidence: [], risks: [] },
    investmentCase: { opportunityClass: 'NONE', thesisType: 'NONE', bucket: '', side: null, estimatedProbabilityRangePct: [null, null], executablePriceCents: null, edgeRangePct: [null, null], whyNow: '', catalyst: '', invalidation: '' },
    decision: { action: 'NO_TRADE', confidence: 'low', summary: item.error || '该历史记录没有可解析的决策结果。', recheckWhen: '' },
    trade: null, analyzedAt: item.createdAt, modelName: item.modelName || '--', source: 'fallback', inputCounts: { metar: 0, taf: 0, nwp: 0, market: 0 },
  }
  return {
    runGroup: item.runGroup || `history-${item.id}`,
    createdAt: item.createdAt,
    snapshot,
    runs: [{ runKey: `history:${item.id}`, modelKey: 'deepseek', modelLabel: item.modelName || item.provider || '--', promptKey: 'mispricing_v4', promptLabel: `${item.templateKey} · ${item.templateVersion}`, result: result || fallback, rawResponse: item.responseText, requestJson: item.requestJson, messagesJson: item.messagesJson, status: item.status, error: item.error }],
  }
}

function actionLabel(action: WeatherMarketDecisionResult['decision']['action']) {
  return action === 'TRADE' ? '交易' : action === 'WATCH' ? '观察' : '不交易'
}

export function WeatherDecisionExperimentFeature({ city, metarRows, tafRows, nwpData, marketLines }: {
  city: City
  metarRows: MetarInput[]
  tafRows: TafInput[]
  nwpData: NwpPanelData | null
  marketLines: WeatherMarketLine[]
}) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [experiment, setExperiment] = useState<Experiment | null>(null)
  const [job, setJob] = useState<ExperimentJob | null>(null)
  const [models, setModels] = useState<Record<ModelKey, boolean>>({ deepseek: true, gemini: true, gpt_56_sol: false, claude_opus_46_high: false, grok_45: false })
  const [prompts, setPrompts] = useState<Record<PromptKey, boolean>>({ mispricing_v4: true, investment_v1: false })
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [selectedHistoryId, setSelectedHistoryId] = useState<number | null>(null)
  const [view, setView] = useState<{ title: string; content: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [position, setPosition] = useState({ x: 120, y: 70 })
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null)

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true)
    try {
      const response = await fetch(`/api/weather-analysis/decision-experiment/history?cityId=${city.id}&limit=100`)
      const payload = await readApiJson<{ success: boolean; items?: HistoryItem[] }>(response)
      if (response.ok && payload.success) setHistory(payload.items ?? [])
    } catch (historyError) {
      if (historyError instanceof NonJsonApiResponseError) setView({ title: `历史接口 · 非 JSON 响应（HTTP ${historyError.status}）`, content: historyError.rawResponse })
    } finally {
      setHistoryLoading(false)
    }
  }, [city.id])

  async function selectHistory(id: number | null) {
    setSelectedHistoryId(id)
    if (id === null) return
    setLoading(true)
    setError(null)
    try {
      const response = await fetch(`/api/weather-analysis/decision-experiment/history/${id}`)
      const payload = await readApiJson<{ success: boolean; item?: HistoryDetail; error?: string; detail?: string }>(response)
      if (!response.ok || !payload.success || !payload.item) throw new Error(payload.detail || payload.error || '读取历史版本失败')
      setExperiment(experimentFromHistory(payload.item))
    } catch (historyError) {
      if (historyError instanceof NonJsonApiResponseError) setView({ title: `历史详情接口 · 非 JSON 响应（HTTP ${historyError.status}）`, content: historyError.rawResponse })
      setError(historyError instanceof Error ? historyError.message : '读取历史版本失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (open) void loadHistory()
  }, [open, loadHistory])

  useEffect(() => {
    if (!job || job.status === 'completed' || job.status === 'failed') return
    let active = true
    const poll = async () => {
      try {
        const response = await fetch(`/api/weather-analysis/decision-experiment/jobs/${job.id}`)
        const payload = await readApiJson<{ success: boolean; job?: ExperimentJob; error?: string; detail?: string }>(response)
        if (!response.ok || !payload.success || !payload.job) throw new Error(payload.detail || payload.error || '读取任务状态失败')
        if (!active) return
        setJob(payload.job)
        if (payload.job.status === 'completed' && payload.job.result) {
          setExperiment(payload.job.result)
          setSelectedHistoryId(null)
          void loadHistory()
        }
        if (payload.job.status === 'failed') setError(payload.job.error || '实验任务失败')
      } catch (pollError) {
        if (!active) return
        if (pollError instanceof NonJsonApiResponseError) setView({ title: `任务状态接口 · 非 JSON 响应（HTTP ${pollError.status}）`, content: pollError.rawResponse })
        setError(pollError instanceof Error ? pollError.message : '读取任务状态失败')
      }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 2000)
    return () => { active = false; window.clearInterval(timer) }
  }, [job, loadHistory])

  function startDrag(event: ReactMouseEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    dragRef.current = { startX: event.clientX, startY: event.clientY, originX: position.x, originY: position.y }
    const onMove = (move: MouseEvent) => {
      const drag = dragRef.current
      if (!drag) return
      setPosition({ x: Math.max(8, drag.originX + move.clientX - drag.startX), y: Math.max(8, drag.originY + move.clientY - drag.startY) })
    }
    const onUp = () => {
      dragRef.current = null
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  async function runExperiment() {
    const modelKeys = (Object.keys(models) as ModelKey[]).filter((key) => models[key])
    const promptKeys = (Object.keys(prompts) as PromptKey[]).filter((key) => prompts[key])
    if (!modelKeys.length || !promptKeys.length || loading) return
    setLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/weather-analysis/decision-experiment', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cityId: city.id,
          modelKeys,
          promptKeys,
          metarRaw: metarRows.map((row) => row.raw_text),
          tafRaw: tafRows.map((row) => row.raw_text),
          nwpData: (nwpData?.models ?? []).map((model) => ({ label: model.modelLabel, freshness: model.freshness.status, hourly: model.hourly.filter((point) => !nwpData?.localDate || point.time.startsWith(nwpData.localDate)).map((point) => ({ localTime: point.time, temperatureC: point.temperature_2m })) })),
          marketLines,
        }),
      })
      const payload = await readApiJson<{ success: boolean; job?: ExperimentJob; error?: string; detail?: string }>(response)
      if (!response.ok || !payload.success || !payload.job) throw new Error(payload.detail || payload.error || '创建实验任务失败')
      setJob(payload.job)
      setSelectedHistoryId(null)
    } catch (runError) {
      if (runError instanceof NonJsonApiResponseError) setView({ title: `决策实验接口 · 非 JSON 响应（HTTP ${runError.status}）`, content: runError.rawResponse })
      setError(runError instanceof Error ? runError.message : '实验运行失败')
    } finally {
      setLoading(false)
    }
  }

  async function copy(content: string) {
    await navigator.clipboard.writeText(content)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1600)
  }

  return <>
    <button type="button" onClick={() => setOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded border border-indigo-200 px-2.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50" title="运行同一输入快照下的多模型决策实验"><Beaker size={15} />决策实验</button>
    {open ? <div className="fixed inset-0 z-[130] bg-slate-950/20"><div className="fixed w-[min(880px,calc(100vw-32px))] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl" style={{ left: position.x, top: position.y }}>
      <div onMouseDown={startDrag} className="flex cursor-move items-center justify-between border-b border-slate-200 px-4 py-3"><div><div className="text-sm font-bold text-slate-950">机场天气决策实验</div><div className="text-xs text-slate-500">同一输入快照 · 多模型 / 多 Prompt 赛马</div></div><button type="button" onMouseDown={(event) => event.stopPropagation()} onClick={() => setOpen(false)} className="rounded p-1 text-slate-500 hover:bg-slate-100"><X size={17} /></button></div>
      <div className="max-h-[78vh] space-y-3 overflow-auto p-4 text-sm">
        <div className="flex flex-wrap items-center gap-3 rounded border border-slate-200 bg-slate-50 p-3"><span className="font-semibold text-slate-700">Prompt</span>{([['mispricing_v4', '错价判断 v4'], ['investment_v1', '投资筛选 v1']] as const).map(([key, label]) => <label key={key} className="inline-flex items-center gap-1.5 text-xs"><input type="checkbox" checked={prompts[key]} onChange={(event) => setPrompts((current) => ({ ...current, [key]: event.target.checked }))} />{label}</label>)}<span className="font-semibold text-slate-700">模型</span>{([['deepseek', 'DeepSeek V4 Pro'], ['gemini', 'Gemini 3.1 Pro Preview'], ['gpt_56_sol', 'GPT-5.6 Sol'], ['claude_opus_46_high', 'Claude Opus 4.6 High'], ['grok_45', 'Grok 4.5']] as const).map(([key, label]) => <label key={key} className="inline-flex items-center gap-1.5 text-xs"><input type="checkbox" checked={models[key]} onChange={(event) => setModels((current) => ({ ...current, [key]: event.target.checked }))} />{label}</label>)}<button type="button" onClick={() => void runExperiment()} disabled={loading || job?.status === 'queued' || job?.status === 'running' || !Object.values(models).some(Boolean) || !Object.values(prompts).some(Boolean)} className="ml-auto inline-flex items-center gap-1.5 rounded border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 disabled:opacity-50"><Play size={14} />{loading ? '创建任务中' : job?.status === 'queued' || job?.status === 'running' ? '任务运行中' : '基于当前快照运行'}</button></div>
        {job && (job.status === 'queued' || job.status === 'running') ? <div className="rounded border border-indigo-200 bg-indigo-50 p-3 text-indigo-800"><div className="font-semibold">后台实验任务正在运行</div><div className="mt-1 text-xs">任务 {job.id} · {job.status === 'queued' ? '等待启动' : '模型分析中'}。此窗口会每 2 秒查询一次状态；关闭后也会继续保存结果到历史。</div></div> : null}
        <div className="flex flex-wrap items-center gap-2 rounded border border-slate-200 bg-white p-3 text-xs"><span className="font-semibold text-slate-700">历史版本</span><select value={selectedHistoryId ?? ''} onChange={(event) => void selectHistory(event.target.value ? Number(event.target.value) : null)} disabled={loading || historyLoading} className="min-w-[360px] rounded border border-slate-200 bg-white px-2 py-1.5 text-slate-700"><option value="">当前实验结果</option>{history.map((item) => <option key={item.id} value={item.id}>{item.createdAt} · {item.modelName || item.provider || '--'} · {item.templateVariant || `${item.templateKey} ${item.templateVersion}`} · {item.status}</option>)}</select><button type="button" onClick={() => void loadHistory()} disabled={historyLoading || loading} className="rounded border border-slate-200 px-2 py-1.5 text-slate-600 disabled:opacity-50">{historyLoading ? '读取中' : '刷新历史'}</button><span className="text-slate-400">每一项均为一次持久化的一问一答。</span></div>
        {error ? <div className="rounded bg-rose-50 p-3 text-rose-700">{error}</div> : null}
        {experiment ? <><div className="flex flex-wrap items-center gap-2 text-xs text-slate-500"><span>实验批次：{experiment.runGroup} · {experiment.createdAt}</span><button type="button" onClick={() => setView({ title: '本次实验 · 冻结的原始输入快照', content: JSON.stringify(experiment.snapshot, null, 2) })} className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700"><Braces size={13} />查看共享输入快照</button></div><div className="grid gap-3 md:grid-cols-2">{experiment.runs.map((run) => <div key={run.runKey} className="rounded border border-slate-200 p-3"><div className="flex items-center justify-between"><div><div className="font-bold text-slate-950">{run.modelLabel}</div><div className="text-xs text-slate-500">{run.promptLabel}</div></div><span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-bold">{actionLabel(run.result.decision.action)}</span></div><div className="mt-2 font-semibold leading-6 text-slate-800">{run.result.decision.summary || run.error || '--'}</div>{run.result.trade ? <div className="mt-2 text-xs font-semibold">Buy {run.result.trade.side} · {run.result.trade.bucket} · {run.result.trade.buyPriceCents}¢</div> : null}<div className="mt-3 flex flex-wrap gap-2"><button type="button" onClick={() => setView({ title: `${run.modelLabel} / ${run.promptLabel} · 完整 messages 入参`, content: run.messagesJson })} className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs"><Braces size={13} />查看入参</button><button type="button" onClick={() => setView({ title: `${run.modelLabel} / ${run.promptLabel} · API 请求参数`, content: run.requestJson })} className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs"><Braces size={13} />请求参数</button><button type="button" onClick={() => setView({ title: `${run.modelLabel} / ${run.promptLabel} · 模型 RAW 返回`, content: run.rawResponse || run.error || '没有收到模型 RAW 返回。' })} className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs"><Braces size={13} />查看 RAW</button></div></div>)}</div></> : <div className="rounded border border-dashed border-slate-200 p-6 text-center text-slate-500">选择模型与 Prompt 后运行。每个组合会使用同一份已冻结的 METAR、TAF、NWP 与盘口快照。</div>}
        {view ? <div className="rounded border border-slate-200 p-3"><div className="mb-2 flex items-center justify-between"><div className="font-semibold">{view.title}</div><button type="button" onClick={() => void copy(view.content)} className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs">{copied ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}{copied ? '已复制' : '复制'}</button></div><pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-50 p-3 text-xs leading-5 text-slate-700">{view.content}</pre></div> : null}
      </div>
    </div></div> : null}
  </>
}
