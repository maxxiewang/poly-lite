import type { WeatherAgentAudit, WeatherAgentEvidenceReference } from '@/services/weather-agent/weather-agent-client'

const ANSWER_STATUS = { AVAILABLE: '已取得资料', PARTIAL: '资料部分可用', UNAVAILABLE: '缺少资料' }

export function EvidenceFacts({ item }: { item: WeatherAgentEvidenceReference }) {
  return <>
    {item.observed_at && <p className="mt-1 text-xs text-slate-500">观测／预报发布时间：{new Date(item.observed_at).toISOString()} · UTC</p>}
    {!!item.facts?.length && <dl className="mt-2 space-y-2 text-xs leading-5">{item.facts.map((fact) => <div key={fact.label}><dt className="font-medium text-slate-600">{fact.label}</dt><dd className="break-words whitespace-pre-wrap text-slate-700">{fact.value}</dd></div>)}</dl>}
  </>
}

export function ResearchAudit({ audit }: { audit: WeatherAgentAudit }) {
  const research = audit.research_audit
  const reasoning = audit.threshold_reasoning
  if (!research && !reasoning && !audit.scientific_assessments?.length) return null
  return <div className="space-y-4 text-sm">
    {research && <section className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <h3 className="font-semibold text-slate-900">独立物理初诊</h3>
      <p className="mt-1 text-xs text-slate-500">本阶段未提供任务阈值、TAF 最高温及上一轮结论。</p>
      <p className="mt-2 leading-6 text-slate-700">{research.diagnosis.observed_evolution}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-700">{research.diagnosis.competing_explanations.map((text, i) => <li key={i}>{text}</li>)}</ul>
      {research.answers.map((answer, i) => <details key={i} className="mt-3 rounded border border-slate-200 bg-white p-2">
        <summary className="cursor-pointer font-medium text-slate-800">{answer.request.question}<span className="ml-2 text-xs font-normal text-slate-500">{ANSWER_STATUS[answer.status]}</span></summary>
        <p className="mt-2 text-xs leading-5 text-slate-700">待检验解释：{answer.request.hypothesis}</p>
        <p className="mt-1 text-xs leading-5 text-slate-700">支持特征：{answer.request.expected_support}</p>
        <p className="mt-1 text-xs leading-5 text-slate-700">反证特征：{answer.request.expected_counter}</p>
        {answer.limitations.map((text, j) => <p key={j} className="mt-1 text-xs text-amber-800">{text}</p>)}
        <p className="mt-2 break-all text-xs text-slate-500">引用：{answer.evidence_ids.join(' · ') || '无'}</p>
        <details className="mt-2"><summary className="cursor-pointer text-xs text-slate-500">查看冻结资料</summary><pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words text-xs text-slate-600">{JSON.stringify(answer.facts, null, 2)}</pre></details>
      </details>)}
      <p className="mt-2 text-xs leading-5 text-slate-500">预测可靠度尚未统计验收；MEDIUM／HIGH 是模型判断等级，不代表经过校准的成功概率。</p>
    </section>}
    {reasoning && <section className="rounded-lg border border-blue-100 bg-blue-50/50 p-3">
      <h3 className="font-semibold text-slate-900">阈值判断依据</h3>
      <dl className="mt-2 space-y-2 leading-6 text-slate-700">
        <div><dt className="text-xs font-medium text-slate-500">已观测过程</dt><dd>{reasoning.observed_process}</dd></div>
        <div><dt className="text-xs font-medium text-slate-500">剩余升温与阈值</dt><dd>{reasoning.remaining_warming_argument}</dd></div>
        <div><dt className="text-xs font-medium text-slate-500">相对 TAF 增加的信息</dt><dd>{reasoning.forecast_comparison}</dd></div>
        <div><dt className="text-xs font-medium text-slate-500">为什么最强反证没有占优</dt><dd>{reasoning.strongest_counterargument_response}</dd></div>
      </dl>
      {!!reasoning.unresolved_assumptions.length && <ul className="mt-2 list-disc pl-5 text-xs text-amber-800">{reasoning.unresolved_assumptions.map((text, i) => <li key={i}>{text}</li>)}</ul>}
    </section>}
    {!!audit.scientific_assessments?.length && <details className="rounded-lg border border-slate-200 p-3">
      <summary className="cursor-pointer font-medium text-slate-800">完整气象分析</summary>
      <div className="mt-3 space-y-3">{audit.scientific_assessments.map((item) => <div key={item.name}>
        <h4 className="text-xs font-semibold text-slate-600">{item.name} · {item.status}</h4><p className="mt-1 leading-6 text-slate-700">{item.finding}</p>
        {!!item.missing_evidence.length && <p className="text-xs text-amber-800">缺口：{item.missing_evidence.join('；')}</p>}
        <p className="mt-1 break-all text-xs text-slate-400">支持：{item.supporting_evidence_ids.join(' · ') || '无'}；反证：{item.counter_evidence_ids.join(' · ') || '无'}</p>
      </div>)}</div>
    </details>}
  </div>
}
