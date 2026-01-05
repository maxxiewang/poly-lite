/**
 * Bark 推送服务
 */
import axios from 'axios'
import { agentConfig } from '../config'
import { formatEndDate } from '@/utils/formatters'
import type { Recommendation } from '../schemas'

// 已推送记录（内存缓存，重启后清空）
const pushedCache = new Map<string, number>()

// 模型结果接口
export interface ModelResult {
  model_name: string
  recommend: boolean
  direction: string
  confidence: number
  market_type: string
  analysis_summary: string
  risk_warning: string
  created_at: string
  duration_ms: number
}

// TOP3 持仓者数据
export interface Top3Holder {
  trader_name: string
  direction: string
  invested_usd: number
  smart_score: number | null
}

/**
 * 推送到 Bark
 */
function cleanText(text: string | null | undefined, maxLen: number): string {
  if (!text) return ''
  const t = text.replace(/\s+/g, ' ').trim()
  if (t.length <= maxLen) return t
  return t.slice(0, maxLen - 1) + '…'
}

function formatStartTime(time?: string | null): string {
  if (!time) return ''
  const formatted = formatEndDate(time)
  return formatted === '未知' ? '' : formatted
}

function formatVolume(volume: number): string {
  if (volume >= 1000000) {
    return `$${(volume / 1000000).toFixed(1)}M`
  } else if (volume >= 1000) {
    return `$${(volume / 1000).toFixed(1)}K`
  }
  return `$${volume.toLocaleString()}`
}

export async function pushToBark(recommendation: Recommendation, modelResults?: ModelResult[], top3Holders?: Top3Holder[]): Promise<boolean> {
  const { server, key } = agentConfig.bark
  if (!key) {
    console.warn('[Bark] 未配置 BARK_KEY，跳过推送')
    return false
  }
  // 检查是否已推送过（去重）- 同一场比赛只推一次
  const cacheKey = recommendation.event_id
  const lastPushed = pushedCache.get(cacheKey)
  const now = Date.now()
  if (lastPushed && (now - lastPushed) < agentConfig.dedupeHours * 60 * 60 * 1000) {
    console.log(`[Bark] 跳过重复推送: ${recommendation.event_title}`)
    return false
  }
  // 构建消息
  const strengthLabel = recommendation.confidence >= 70 ? 'Strong' : recommendation.confidence >= 55 ? 'Solid' : 'Weak'
  const emoji = recommendation.confidence >= 70 ? '🟢' : recommendation.confidence >= 55 ? '🔵' : '⚪'
  const title = `${emoji} ${recommendation.direction} | ${strengthLabel} ${recommendation.confidence}`
  const bodyParts: string[] = []
  bodyParts.push(`📊 ${recommendation.event_title}`)
  if (recommendation.volume) {
    bodyParts.push(`💰 交易量: ${formatVolume(recommendation.volume)}`)
  }
  bodyParts.push('')
  if (modelResults && modelResults.length > 0) {
    modelResults.forEach(model => {
      const recommendLabel = model.recommend ? 'BET' : 'SKIP'
      const modelEmoji = model.recommend ? '✅' : '❌'
      bodyParts.push(`${modelEmoji} ${model.model_name}: ${recommendLabel} | ${model.direction || '-'} | ${model.market_type || '-'} | ${model.confidence}%`)
    })
    bodyParts.push('')
  }
  if (top3Holders && top3Holders.length > 0) {
    bodyParts.push('TOP3:')
    top3Holders.forEach(holder => {
      const name = holder.trader_name.length > 12 ? holder.trader_name.slice(0, 12) : holder.trader_name
      const score = holder.smart_score !== null ? holder.smart_score.toFixed(1) : 'N/A'
      bodyParts.push(`${name} → ${holder.direction} | $${holder.invested_usd.toLocaleString()} | Score: ${score}`)
    })
    bodyParts.push('')
  }
  if (recommendation.analysis_summary) bodyParts.push(recommendation.analysis_summary)
  if (recommendation.risk_warning) bodyParts.push(`风险:${recommendation.risk_warning}`)
  const body = bodyParts.join('\n')
  try {
    const url = `${server}/${key}/${encodeURIComponent(title)}/${encodeURIComponent(body)}`
    const response = await axios.get(url, {
      params: {
        group: 'poly-agent',
        sound: 'minuet',
      },
      timeout: 10000,
    })
    if (response.data?.code === 200) {
      console.log(`[Bark] 推送成功: ${recommendation.event_title}`)
      pushedCache.set(cacheKey, now)
      return true
    } else {
      console.error('[Bark] 推送失败:', response.data)
      return false
    }
  } catch (error) {
    console.error('[Bark] 推送异常:', error)
    return false
  }
}

/**
 * 清理过期缓存
 */
export function cleanupCache(): void {
  const now = Date.now()
  const expireMs = agentConfig.dedupeHours * 60 * 60 * 1000
  Array.from(pushedCache.entries()).forEach(([key, time]) => {
    if (now - time > expireMs) {
      pushedCache.delete(key)
    }
  })
}
