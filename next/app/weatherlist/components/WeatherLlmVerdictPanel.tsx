'use client'

import { Sparkles } from 'lucide-react'

import { tradingBiasZh } from '../helpers'

type SharedLlmAnalysis = {
  analysis_allowed: boolean
  blocking_reason: string
  action?: 'NO_LOW' | 'NO_HIGH' | 'SKIP'
  chain_assessment: {
    summary: string
    confidence: 'low' | 'medium' | 'high'
    model_trust: 'low' | 'medium' | 'high'
  }
  supporting_evidence: string[]
  disruptive_evidence: string[]
  trading_bias: 'bullish' | 'cautious bullish' | 'neutral' | 'cautious bearish' | 'bearish'
}

type WeatherLlmVerdictPanelProps = {
  title: string
  description: string
  loading: boolean
  error: string | null
  data:
    | {
        analysis: SharedLlmAnalysis
        analyzedAt: string
        modelName: string
        durationMs: number
      }
    | null
  onRun: () => void
  emptyText: string
}

function renderLines(items: string[], emptyText: string) {
  if (!items.length) return <div className="text-gray-500">{emptyText}</div>
  return items.map((item) => <div key={item}>• {item}</div>)
}

export function WeatherLlmVerdictPanel({
  title,
  description,
  loading,
  error,
  data,
  onRun,
  emptyText,
}: WeatherLlmVerdictPanelProps) {
  return (
    <div className="rounded-xl border border-fuchsia-200 bg-fuchsia-50/60 p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-fuchsia-900">
            <Sparkles className="h-4 w-4" />
            {title}
          </div>
          <div className="mt-1 text-sm text-gray-600">{description}</div>
        </div>
        <button
          onClick={onRun}
          className="inline-flex items-center gap-2 rounded-lg bg-fuchsia-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-fuchsia-700"
        >
          <Sparkles className={`h-4 w-4 ${loading ? 'animate-pulse' : ''}`} />
          {loading ? '分析中...' : data ? '重新分析' : '开始分析'}
        </button>
      </div>

      {error ? (
        <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
      ) : null}

      {data ? (
        <div className="mt-4 space-y-3">
          <div className="grid grid-cols-1 gap-3 text-sm md:grid-cols-4">
            <div className="rounded-lg border border-fuchsia-100 bg-white p-3">
              <div className="text-xs text-gray-500">结论</div>
              <div className="mt-1 font-medium text-gray-900">{data.analysis.chain_assessment.summary}</div>
            </div>
            <div className="rounded-lg border border-fuchsia-100 bg-white p-3">
              <div className="text-xs text-gray-500">交易倾向</div>
              <div className="mt-1 font-mono text-gray-900">{data.analysis.trading_bias}</div>
              <div className="mt-1 text-xs text-gray-500">{tradingBiasZh(data.analysis.trading_bias)}</div>
            </div>
            <div className="rounded-lg border border-fuchsia-100 bg-white p-3">
              <div className="text-xs text-gray-500">Action</div>
              <div className="mt-1 font-mono text-gray-900">{data.analysis.action || '--'}</div>
            </div>
            <div className="rounded-lg border border-fuchsia-100 bg-white p-3">
              <div className="text-xs text-gray-500">置信度 / 模型信任</div>
              <div className="mt-1 font-mono text-gray-900">
                {data.analysis.chain_assessment.confidence} / {data.analysis.chain_assessment.model_trust}
              </div>
            </div>
            <div className="rounded-lg border border-fuchsia-100 bg-white p-3">
              <div className="text-xs text-gray-500">调用信息</div>
              <div className="mt-1 text-gray-900">
                {data.modelName} / {data.durationMs}ms
              </div>
              <div className="mt-1 text-xs text-gray-500">{new Date(data.analyzedAt).toLocaleString('zh-CN')}</div>
            </div>
          </div>

          {!data.analysis.analysis_allowed ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              当前不建议生产级判断：{data.analysis.blocking_reason || '数据或窗口受限'}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 text-sm md:grid-cols-2">
            <div className="rounded-lg border border-fuchsia-100 bg-white p-3">
              <div className="mb-2 text-xs font-semibold text-gray-500">支持证据</div>
              <div className="space-y-1 text-gray-700">
                {renderLines(data.analysis.supporting_evidence.slice(0, 4), '暂无明显支持证据')}
              </div>
            </div>
            <div className="rounded-lg border border-fuchsia-100 bg-white p-3">
              <div className="mb-2 text-xs font-semibold text-gray-500">破坏证据</div>
              <div className="space-y-1 text-gray-700">
                {renderLines(data.analysis.disruptive_evidence.slice(0, 4), '暂无明显破坏证据')}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-3 text-sm text-gray-600">{emptyText}</div>
      )}
    </div>
  )
}
