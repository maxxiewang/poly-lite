'use client'

import { useState } from 'react'
import { Brain, RefreshCw, X } from 'lucide-react'

import type { City } from '@/app/weatherlist/types'
import type { NwpPanelData } from '@/app/weather-analysis/components/NwpAnalysisPanel'
import type { WeatherMarketDecisionResult, WeatherMarketLine } from '@/services/weather-analysis/weather-market-decision-types'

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
  const [result, setResult] = useState<WeatherMarketDecisionResult | null>(null)

  async function requestDecision() {
    if (loading || !city.airportCode) return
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
      const payload = await response.json() as { success: boolean; data?: WeatherMarketDecisionResult; error?: string; detail?: string }
      if (!response.ok || !payload.success || !payload.data) throw new Error(payload.detail || payload.error || 'T3 决策失败')
      setResult(payload.data)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'T3 决策失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <button type="button" onClick={() => void requestDecision()} disabled={!city.airportCode || loading} className="inline-flex h-8 items-center gap-1.5 rounded border border-slate-200 px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50" title="T3：天气与盘口决策">
        <Brain size={15} className={loading ? 'animate-pulse text-emerald-600' : ''} />
        {loading ? 'T3分析中' : 'T3决策'}
      </button>
      {open ? (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/20 p-4">
          <div className="w-full max-w-[560px] rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="text-sm font-bold text-slate-950">T3 盘口决策</div>
              <button type="button" onClick={() => setOpen(false)} className="rounded p-1 text-slate-500 hover:bg-slate-100" title="关闭"><X size={17} /></button>
            </div>
            <div className="space-y-3 p-4 text-sm">
              {loading ? <div className="py-5 text-center text-slate-500">正在分析天气与盘口…</div> : null}
              {error ? <div className="rounded bg-rose-50 px-3 py-2 text-rose-700">{error}</div> : null}
              {!loading && !error && result ? (
                <>
                  <div className="flex items-center gap-2">
                    <span className={`rounded px-2 py-1 text-sm font-bold ${actionClass(result.decision.action)}`}>{actionLabel(result.decision.action)}</span>
                    <span className="text-xs text-slate-400">置信度：{result.decision.confidence}</span>
                  </div>
                  <div className="text-base font-semibold leading-7 text-slate-950">{result.decision.summary || '模型未提供说明。'}</div>
                  {result.trade ? <div className="rounded border border-slate-200 px-3 py-2.5"><div className="font-semibold text-slate-950">Buy {result.trade.side} · {result.trade.bucket}{result.trade.buyPriceCents != null ? ` · ${result.trade.buyPriceCents}¢` : ''}</div>{result.trade.reason ? <div className="mt-1 text-slate-600">{result.trade.reason}</div> : null}</div> : null}
                  {result.decision.recheckWhen ? <div className="text-xs text-slate-500">复查条件：{result.decision.recheckWhen}</div> : null}
                </>
              ) : null}
              {!loading && !error && !result ? <div className="text-slate-500">暂无结果。</div> : null}
            </div>
            <div className="flex justify-end border-t border-slate-100 px-4 py-3"><button type="button" onClick={() => void requestDecision()} disabled={loading} className="inline-flex items-center gap-1.5 rounded border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><RefreshCw size={14} className={loading ? 'animate-spin' : ''} />重新分析</button></div>
          </div>
        </div>
      ) : null}
    </>
  )
}
