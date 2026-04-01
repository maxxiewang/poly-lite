/**
 * Weather 聪明钱分析模型
 *
 * 评分构成：
 * - 整体ROI: 40%
 * - 整体胜率: 35%
 * - 盈亏比: 15%
 * - 天气专精度: 15%
 */

export interface WeatherTrade {
  invested_usd: number
  realized_gain_usd: number
}

export interface WeatherTraderData {
  weatherTrades: WeatherTrade[]
  totalInvestedAllMarkets: number  // 用户在所有市场的总投资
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

  // 盈亏比指标
  profitFactor: number
  avgWin: number
  avgLoss: number

  // 专精度指标
  weatherConcentration: number  // Weather 投资占比 (0-1)

  // 统计数据
  totalTrades: number
  totalInvested: number
  totalRealizedGain: number
}

/**
 * 分析 Weather 交易者
 */
export function analyzeWeatherTrader(
  trades: WeatherTrade[],
  totalInvestedAllMarkets: number = 0
): WeatherAnalysis {
  const result: WeatherAnalysis = {
    score: 0,
    level: 'NOISE',
    label: '样本不足',
    canFollow: false,
    totalRoi: 0,
    winRate: 0,
    profitFactor: 0,
    avgWin: 0,
    avgLoss: 0,
    weatherConcentration: 0,
    totalTrades: trades.length,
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

  const winTrades = trades.filter(t => t.realized_gain_usd > 0)
  const lossTrades = trades.filter(t => t.realized_gain_usd <= 0)
  result.winRate = winTrades.length / trades.length

  // 盈亏比计算（Profit Factor）
  const totalWins = winTrades.reduce((s, t) => s + t.realized_gain_usd, 0)
  const totalLosses = Math.abs(lossTrades.reduce((s, t) => s + t.realized_gain_usd, 0))
  result.profitFactor = totalLosses > 0 ? totalWins / totalLosses : (totalWins > 0 ? 10 : 0)
  result.avgWin = winTrades.length > 0 ? totalWins / winTrades.length : 0
  result.avgLoss = lossTrades.length > 0 ? totalLosses / lossTrades.length : 0

  // 计算天气专精度（Weather 投资 / 总投资）
  result.weatherConcentration = totalInvestedAllMarkets > 0
    ? Math.min(result.totalInvested / totalInvestedAllMarkets, 1)
    : 1  // 如果无法获取总投资，默认为 1（100% 专注）

  // 计算得分 (0-100)
  // 盈亏比评分：PF >= 2 得满分，线性递减到 PF = 0 得 0 分
  const pfScore = Math.min(result.profitFactor / 2, 1) * 15
  // 专精度评分：集中度 >= 50% 得满分，线性递减
  const concentrationScore = Math.min(result.weatherConcentration / 0.5, 1) * 15
  const roiScore = Math.max(0, result.totalRoi) * 40
  const winRateScore = result.winRate * 35

  result.score = Math.round((roiScore + winRateScore + pfScore + concentrationScore) * 10) / 10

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
    result.profitFactor >= 1.5 &&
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
      description: '各项指标优秀，盈亏比健康，是真正的天气聪明钱。',
      action: '🔥 重点跟单',
    }
  } else if (score >= 60) {
    return {
      level: 'SHARP',
      label: '聪明钱',
      description: '有明显的盈利能力，盈亏比良好，属于稳健型天气预测玩家。',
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
