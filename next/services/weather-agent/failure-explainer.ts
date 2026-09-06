import type { WeatherAgentFailureAudit } from './weather-agent-client'

export type WeatherAgentFailureCategory =
  | 'supplier'
  | 'model_protocol'
  | 'evidence_integrity'
  | 'evidence_quality'
  | 'task_runtime'
  | 'timeout'
  | 'unknown'

export type WeatherAgentFailureExplanation = {
  category: WeatherAgentFailureCategory
  categoryLabel: string
  stageLabel: string
  headline: string
  explanation: string
  recovery: string
}

const STAGE_LABELS: Record<string, string> = {
  initial_evidence: '基础航空证据获取',
  configured_evidence_prefetch: '配置证据预取',
  configured_evidence_retry: '配置证据补采',
  scientific_investigation: '中立科学调查模型',
  selected_analog_outcome_reveal: '相似日结果揭示',
  threshold_debate: '阈值双侧研究与裁决',
}

function normalized(...parts: Array<string | null | undefined>) {
  return parts.filter(Boolean).join('\n').toLowerCase()
}

function includesAny(value: string, fragments: string[]) {
  return fragments.some(fragment => value.includes(fragment))
}

export function weatherAgentStageLabel(stage: string | null) {
  return stage ? (STAGE_LABELS[stage] ?? `未识别阶段：${stage}`) : '未记录阶段'
}

/**
 * Translate the persisted, machine-safe audit into an operator diagnosis.
 * It never changes task status or infers a weather decision from a failure.
 */
export function explainWeatherAgentFailure(audit: WeatherAgentFailureAudit): WeatherAgentFailureExplanation {
  const detail = normalized(audit.error_type, audit.failure_code, ...audit.failure_details)
  const stageLabel = weatherAgentStageLabel(audit.failed_stage)
  const isInitialEvidence = audit.failed_stage === 'initial_evidence'

  if (includesAny(detail, ['service_shutdown', 'service_restarted'])) {
    return {
      category: 'task_runtime', categoryLabel: '任务执行器中断', stageLabel,
      headline: '服务在任务完成前停止，未产生天气结论。',
      explanation: '这是进程/部署生命周期中断，不代表数据、模型或天气判断发生了否定结论。',
      recovery: '应由持久化执行器恢复同一任务；在恢复能力上线前，只能保留原审计并由上层按受控策略重新提交。',
    }
  }
  if (includesAny(detail, ['awc http 429', 'http status=429'])) {
    return {
      category: 'supplier', categoryLabel: '外部数据供应商限流', stageLabel,
      headline: isInitialEvidence
        ? 'AWC 在基础 METAR/TAF 获取阶段限流；模型和后续工具均未开始。'
        : 'AWC 在补充气象证据时限流；这不是模型的天气判断失败。',
      explanation: isInitialEvidence
        ? `冻结证据为 ${audit.final_evidence_ids.length} 条，说明本站基础观测尚未建立，不能进入科学调查或输出 YES/NO/WAIT。`
        : '已冻结证据会保留在审计中；缺失来源只能作为证据缺口，不能被解释为晴空、低温或 NO。',
      recovery: '检查 AWC 限流和服务并发；新版会共享请求门并采用有界退避。',
    }
  }
  if (includesAny(detail, ['conflicting ledger evidence', 'duplicate ledger evidence'])) {
    return {
      category: 'evidence_integrity', categoryLabel: '冻结证据身份冲突', stageLabel,
      headline: '同一证据 ID 对应了不同内容，账本拒绝覆盖既有冻结事实。',
      explanation: '这是证据可追溯性保护，不表示天气结论。系统必须保留两份不同快照或拒绝不一致输入，不能静默选择其中一份。',
      recovery: '检查供应商修订数据和证据 ID 规则；同时间的不同内容应使用内容指纹建立独立证据。',
    }
  }
  if (includesAny(detail, ['modelbehaviorerror', 'output_contract_mismatch', 'invalid_json', 'structured_output'])) {
    return {
      category: 'model_protocol', categoryLabel: '模型结构化输出不合规', stageLabel,
      headline: '模型返回未能通过严格结构化校验的内容，未被采纳为天气结论。',
      explanation: '可能是缺字段、错误枚举、额外文本或 SDK/兼容接口协议差异；该结果未被采纳为天气结论，原始模型内容按安全策略不写入审计。',
      recovery: '系统会在同一冻结案卷内有界重试；连续失败后保留 FAILED，不能把不合格输出修补成 YES/NO。',
    }
  }
  if (includesAny(detail, ['maxturnsexceeded', 'max turns'])) {
    return {
      category: 'model_protocol', categoryLabel: '模型回合预算耗尽', stageLabel,
      headline: '模型未在允许的交互回合内完成结构化响应。',
      explanation: '这属于模型/SDK 协议执行问题，不代表模型给出了“不可交易”或“不超过阈值”的结论。',
      recovery: '检查模型端点、回合上限和输入规模；重试必须复用同一冻结案卷。',
    }
  }
  if (includesAny(detail, ['incompleteevidence', 'missing_requirement:', 'required_semantic_evidence'])) {
    return {
      category: 'evidence_quality', categoryLabel: '证据不完整或质量不达标', stageLabel,
      headline: '某个来源没有返回满足机场策略的完整、及时证据。',
      explanation: '该缺口不能被当作正向或反向天气证据；若工作流能够完成，正式结果应为 WAIT，而非 NO。',
      recovery: '检查该机场的必需来源、产品新鲜度和数据质量状态，再决定是否在新的冻结时刻重新分析。',
    }
  }
  if (includesAny(detail, ['timeout', 'timed out'])) {
    return {
      category: 'timeout', categoryLabel: '阶段超时', stageLabel,
      headline: '该阶段未能在受控时间预算内完成。',
      explanation: '超时可能来自供应商、模型或本地处理；它不是任何方向性的天气结论。',
      recovery: '结合工具记录判断慢点；只对同一冻结输入做有界恢复，避免重试风暴。',
    }
  }
  return {
    category: 'unknown', categoryLabel: '未分类工作流异常', stageLabel,
    headline: '审计没有提供足以精确归类的安全诊断。',
    explanation: '任务失败只表示未获得可发布的天气结论；不能据此推断 NO、WAIT 或下单方向。',
    recovery: '查看原始错误类型、阶段和工具记录；若历史记录没有 failure_details，无法事后补回被安全省略的信息。',
  }
}

export function explainWeatherAgentFailureDetail(detail: string) {
  const value = detail.toLowerCase()
  if (value.includes('retryable awc http 429')) return 'AWC 限流：基础航空数据请求被上游暂时拒绝。'
  if (value.includes('incompleteevidence')) return '证据不完整：该来源虽有响应，但未返回机场策略要求的完整产品或有效数据。'
  if (value.includes('model_operation_attempts=')) return `模型调用预算：${detail.replace('model_operation_attempts=', '已尝试 ')}`
  if (value.includes('output_contract_mismatch')) return '结构化输出契约不匹配：模型结果未通过字段/枚举/JSON 校验。'
  if (value.includes('max turns')) return '模型回合已耗尽：未在允许交互回合内形成合格结构化结果。'
  if (value.includes('conflicting ledger evidence')) return '证据账本冲突：同一证据标识返回了不同内容，系统拒绝覆盖冻结事实。'
  if (value.includes('http status=')) return `上游 HTTP 状态：${detail.replace(/^.*http status=/i, '')}`
  return null
}

export function weatherAgentToolLabel(toolName: string) {
  const labels: Record<string, string> = {
    recent_station_metar_analogs: '同站近期 METAR 相似日',
    himawari_point_series: 'Himawari 机场点位辐射/云量',
    himawari_region_sequence: 'Himawari 区域卫星序列',
    meteosat_region_sequence: 'Meteosat 区域卫星序列',
    goes_region_sequence: 'GOES 区域卫星序列',
    radar_reflectivity_sequence: '雷达反射率序列',
  }
  return labels[toolName] ?? toolName
}

export function weatherAgentToolStatusLabel(status: string) {
  const labels: Record<string, string> = {
    SUCCEEDED: '成功',
    FAILED: '失败',
    SKIPPED: '跳过',
  }
  return labels[status] ?? status
}
