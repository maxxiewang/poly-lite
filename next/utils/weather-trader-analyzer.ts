/**
 * Weather 聪明钱分析模型
 *
 * 评分构成：
 * - 整体ROI: 35%
 * - 整体胜率: 30%
 * - 大仓位ROI: 25%
 * - 交易次数: 10%
 *
 * 大仓位门槛: $50
 */

export interface WeatherTrade {
  invested_usd: number
  realized_gain_usd: number
}

export interface WeatherAnalysis {
  // 最终评分
  score: number
  level: 'ELITE' | 'SHARP' | 'SKILLED' | 'NOISE'
  label: string
  canFollow: boolean

  // 基础指标
  totalRoi: number
  winRate: number

  // 大仓位指标（核心）
  bigRoi: number
  bigWinRate: number
  bigTradeThreshold: number

  // 统计数据
  totalTrades: number
  bigTradesCount: number
  totalInvested: number
  totalRealizedGain: number
}

const BIG_TRADE_THRESHOLD = 50 // 大仓位门槛 $50

/**
 * 分析 Weather 交易者
 */
export function analyzeWeatherTrader(trades: WeatherTrade[]): WeatherAnalysis {
  const result: WeatherAnalysis = {
    score: 0,
    level: 'NOISE',
    label: '样本不足',
    canFollow: false,
    totalRoi: 0,
    winRate: 0,
    bigRoi: 0,
    bigWinRate: 0,
    bigTradeThreshold: BIG_TRADE_THRESHOLD,
    totalTrades: trades.length,
    bigTradesCount: 0,
    totalInvested: 0,
    totalRealizedGain: 0,
  }

  // 门槛：至少10笔交易
  if (trades.length < 10) {
    return result
  }

  // 整体指标
  result.totalInvested = trades.reduce((s, t) => s + t.invested_usd, 0)
  result.totalRealizedGain = trades.reduce((s, t) => s + t.realized_gain_usd, 0)
  result.totalRoi = result.totalInvested > 0 ? result.totalRealizedGain / result.totalInvested : 0

  const winCount = trades.filter(t => t.realized_gain_usd > 0).length
  result.winRate = winCount / trades.length

  // 大仓位指标（门槛$50）
  const bigTrades = trades.filter(t => t.invested_usd >= BIG_TRADE_THRESHOLD)
  result.bigTradesCount = bigTrades.length

  if (bigTrades.length > 0) {
    const bigInvested = bigTrades.reduce((s, t) => s + t.invested_usd, 0)
    const bigGain = bigTrades.reduce((s, t) => s + t.realized_gain_usd, 0)
    result.bigRoi = bigInvested > 0 ? bigGain / bigInvested : 0
    result.bigWinRate = bigTrades.filter(t => t.realized_gain_usd > 0).length / bigTrades.length
  }

  // 计算得分 (0-100)
  const roiScore = Math.max(0, result.totalRoi) * 35
  const winRateScore = result.winRate * 30
  const bigRoiScore = Math.max(0, result.bigRoi) * 25
  const countScore = Math.min(trades.length / 20, 1) * 10

  result.score = Math.round((roiScore + winRateScore + bigRoiScore + countScore) * 10) / 10

  // 分级
  if (result.score >= 70) {
    result.level = 'ELITE'
    result.label = '顶级玩家'
  } else if (result.score >= 60) {
    result.level = 'SHARP'
    result.label = '聪明钱'
  } else if (result.score >= 40) {
    result.level = 'SKILLED'
    result.label = '有效玩家'
  }

  // 判断能否跟单
  result.canFollow = (
    (result.level === 'ELITE' || result.level === 'SHARP') &&
    result.bigRoi > 0 &&
    result.winRate >= 0.5 &&
    trades.length >= 10
  )

  return result
}

/**
 * 获取用户画像标签
 */
export function getWeatherTraderPersona(score: number): {
  level: string
  label: string
  description: string
  action: string
} {
  if (score >= 70) {
    return {
      level: 'ELITE',
      label: '顶级玩家',
      description: '各项指标优秀，大仓位盈利能力强，是真正的天气聪明钱。',
      action: '🔥 重点跟单',
    }
  } else if (score >= 60) {
    return {
      level: 'SHARP',
      label: '聪明钱',
      description: '有明显的盈利能力，属于稳健型天气预测玩家。',
      action: '✅ 可以跟单',
    }
  } else if (score >= 40) {
    return {
      level: 'SKILLED',
      label: '有效玩家',
      description: '有一定能力，但不稳定，需要观察。',
      action: '⚠️ 谨慎观察',
    }
  } else {
    return {
      level: 'NOISE',
      label: '噪音',
      description: '不具备参考价值。',
      action: '❌ 不跟单',
    }
  }
}
