/**
 * Polymarket 体育博彩 Smart Money 分析模型 (V15 Sports Edition)
 * 
 * 公式：Smart Score = 基础分 × 可信度因子 × Gini因子 × 剥头皮因子 × 胜率因子
 * 
 * - 基础分(0-100) = 近期PF分(60) + 历史PF分(40)
 *   - 近期PF：limit50全量持仓
 *   - 历史PF：全量持仓
 * 
 * - 可信度因子(0.3-1.0) = f(样本数, 总投入)
 * 
 * - Gini因子(0.5-1.0) = f(盈利分布均匀度)
 * 
 * - 剥头皮因子(0.3-1.0) = f(胜率, 中位数ROI)
 * 
 * - 胜率因子(0.8-1.1) = f(真实胜率，已剔除小额测试单)
 */

interface UserPosition {
  overall_gain_usd: number
  invested_usd: number
}

interface UserStats {
  total_positions?: number    // 全平台总交易数
  total_invested?: number     // 全平台总投入
}

interface AnalysisResultV15 {
  // 最终得分
  score: number

  // 基础分组成
  recent_pf: number           // 近期PF（limit50 TOP80%）
  history_pf: number          // 历史PF（全量 TOP80%）
  recent_pf_score: number     // 近期PF得分（满分60）
  history_pf_score: number    // 历史PF得分（满分40）
  base_score: number          // 基础分（满分100）

  // 因子
  credibility_factor: number  // 可信度因子（0.3-1.0）
  gini: number                // Gini系数（0-1）
  gini_factor: number         // Gini因子（0.85-1.05）
  scalping_factor: number     // 剥头皮因子（0.3-1.0）
  win_rate_factor: number     // 胜率因子（0.8-1.1）
  avg_win_roi: number         // 平均盈利ROI

  // 统计数据
  sample_count: number        // 该市场样本数（limit50）
  heavy_trades_count: number  // 交易笔数
  market_invested: number     // 该市场总投入
  market_gain: number         // 该市场总盈利
  market_win_rate: number     // 该市场胜率
  true_win_rate: number       // 真实胜率（已剔除小额测试单）
  median_invested: number     // 中位数投入金额
}

/**
 * 计算中位数
 */
function getMedian(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2
  }
  return sorted[mid]
}

/**
 * 计算胜率因子（0.8-1.1）
 * 基于真实胜率（已剔除小额测试单）
 * @param winRate - 真实胜率，范围 0.0 ~ 1.0
 * @returns 权重因子 Factor，范围 0.800 ~ 1.100
 */
function calculateWinRateFactor(winRate: number): number {
  const w = Math.max(0, Math.min(winRate, 1.0))
  let factor = 1.0

  if (w >= 0.55) {
    const normalized = (w - 0.55) / 0.45
    factor = 1.0 + 0.10 * Math.sqrt(normalized)
  } else if (w >= 0.40) {
    factor = 1.0 - ((0.55 - w) / 0.15) * 0.10
  } else {
    factor = 0.80 + (w / 0.40) * 0.10
  }

  return Math.round(factor * 1000) / 1000
}

/**
 * 计算真实胜率（已剔除小额测试单）
 * @param positions - 持仓列表
 * @returns { rawWinRate, trueWinRate, winRateFactor, medianInvested }
 */
function calculateTrueWinRate(positions: UserPosition[]): {
  rawWinRate: number
  trueWinRate: number
  winRateFactor: number
  medianInvested: number
} {
  const totalCount = positions.length

  // 1. 如果总样本数为 0，返回默认值
  if (totalCount === 0) {
    return { rawWinRate: 0, trueWinRate: 0, winRateFactor: 1.0, medianInvested: 0 }
  }

  // 计算原始胜率
  const rawWins = positions.filter(p => p.overall_gain_usd > 0 && p.invested_usd > 0).length
  const rawWinRate = rawWins / totalCount

  // 2. 如果【总交易笔数】太少（例如小于5笔），不具备统计学意义，直接按原始胜率计算惩罚/奖励
  if (totalCount < 5) {
    const winRateFactor = calculateWinRateFactor(rawWinRate)
    return {
      rawWinRate,
      trueWinRate: rawWinRate,
      winRateFactor,
      medianInvested: 0
    }
  }

  // 3. 正确调用 getMedian 计算仓位中位数
  const investedAmounts = positions.map(p => p.invested_usd)
  const medianInvested = getMedian(investedAmounts)

  // 4. 剔除低于 M * 0.5 的小额试水单
  const threshold = medianInvested * 0.5
  const validPositions = positions.filter(p => p.invested_usd >= threshold)
  const validCount = validPositions.length

  // 5. 如果过滤后【有效交易笔数】太少，回退到使用原始胜率进行因子计算
  if (validCount < 3) {
    const winRateFactor = calculateWinRateFactor(rawWinRate)
    return {
      rawWinRate,
      trueWinRate: rawWinRate,
      winRateFactor,
      medianInvested
    }
  }

  // 6. 计算最终的真实胜率与因子
  const validWins = validPositions.filter(p => p.overall_gain_usd > 0).length
  const trueWinRate = validWins / validCount
  const winRateFactor = calculateWinRateFactor(trueWinRate)

  // 统一量纲：全部返回 0.0 ~ 1.0 之间的数值，保留 4 位小数
  return {
    rawWinRate: Math.round(rawWinRate * 10000) / 10000,
    trueWinRate: Math.round(trueWinRate * 10000) / 10000,
    winRateFactor,
    medianInvested
  }
}

/**
 * 计算利润的基尼系数，0=均匀分布，1=完全集中
 */
function calculateGini(profits: number[]): number {
  const sorted = profits.filter(p => p > 0).sort((a, b) => a - b)
  const n = sorted.length
  if (n < 2 || sorted.reduce((a, b) => a + b, 0) === 0) return 0
  const cumsum = sorted.reduce((acc, p, i) => acc + (i + 1) * p, 0)
  const total = sorted.reduce((a, b) => a + b, 0)
  return (2 * cumsum) / (n * total) - (n + 1) / n
}

/**
 * 计算PF得分（对数映射）
 * @param pf - Profit Factor
 * @param maxScore - 满分（近期60，历史40）
 */
function calculatePfScore(pf: number, maxScore: number): number {
  const targetCap = 1.8  // PF≈2.5满分，符合预测市场实际（仅12.7%盈利）
  return (Math.min(Math.log2(pf + 1), targetCap) / targetCap) * maxScore
}

/**
 * 计算可信度因子（0.3-1.0）
 * 基于本市场数据，样本太少时惩罚
 * @param marketSampleCount - 本市场样本数
 * @param marketInvested - 本市场总投入
 */
function calculateCredibilityFactor(marketSampleCount: number, marketInvested: number): number {
  // 边界处理：3单触底，50单满分
  const clampedSample = Math.max(3, Math.min(marketSampleCount, 50))
  const clampedAmount = Math.max(100, Math.min(marketInvested, 50000))

  // 归一化到0-1
  const sampleScore = (Math.log(clampedSample) - Math.log(3)) / (Math.log(50) - Math.log(3))
  const amountScore = (Math.log(clampedAmount) - Math.log(100)) / (Math.log(50000) - Math.log(100))

  // 综合（样本70%, 金额30%）
  const combined = sampleScore * 0.7 + amountScore * 0.3

  // 映射到0.3-1.0
  return 0.3 + combined * 0.7
}

/**
 * 计算Gini因子（0.5-1.0）
 * @param gini - Gini系数
 */
function calculateGiniFactor(gini: number): number {
  // gini_factor = 1.0 - gini × 0.5
  // 范围：0.5-1.0
  return Math.max(0.5, 1.0 - gini * 0.5)
}

/**
 * 计算剥头皮因子（0.3-1.0）
 * 使用中位数 ROI 检测，避免极端值干扰
 * 检测条件：胜率 ≥ 75% 且 中位数ROI < 10%
 */
function calculateScalpingFactor(positions: UserPosition[]): { factor: number, avgWinRoi: number, medianInvested: number } {
  const totalCount = positions.length

  // 1. 如果总样本数太少，不惩罚
  if (totalCount < 5) {
    return { factor: 1, avgWinRoi: 0, medianInvested: 0 }
  }

  const wins = positions.filter(p => p.overall_gain_usd > 0 && p.invested_usd > 0)
  const winRate = wins.length / totalCount

  // 2. 计算每笔盈利单的 ROI（使用 getMedian）
  const winRois = wins.map(p => p.overall_gain_usd / p.invested_usd)
  const medianRoi = getMedian(winRois)

  // 3. 计算中位数投入金额（使用 getMedian）
  const investedAmounts = wins.map(p => p.invested_usd)
  const medianInvested = getMedian(investedAmounts)

  // 4. 平均 ROI（用于展示）
  const totalWinInvested = wins.reduce((s, p) => s + p.invested_usd, 0)
  const totalWinGain = wins.reduce((s, p) => s + p.overall_gain_usd, 0)
  const avgWinRoi = totalWinInvested > 0 ? totalWinGain / totalWinInvested : 0

  // 5. 低胜率不惩罚
  if (winRate < 0.40) return { factor: 1, avgWinRoi, medianInvested }

  // 6. 中位数 ROI >= 25% 不惩罚
  if (medianRoi >= 0.25) return { factor: 1, avgWinRoi, medianInvested }

  // 7. 高胜率 + 低中位数ROI = 剥头皮，惩罚因子 0.3-1.0
  const factor = Math.max(0.3, 0.3 + 0.7 * (medianRoi / 0.25))
  return { factor: Math.round(factor * 1000) / 1000, avgWinRoi, medianInvested }
}

/**
 * 从持仓中计算PF（全量计算）
 * @param positions - 持仓列表
 */
function calculatePfFromPositions(positions: UserPosition[]): { pf: number, heavyCount: number, invested: number, gain: number, winRate: number } {
  if (positions.length === 0) {
    return { pf: 1, heavyCount: 0, invested: 0, gain: 0, winRate: 0 }
  }

  const heavyCount = positions.length

  const profit = positions.filter(p => p.overall_gain_usd > 0).reduce((s, p) => s + p.overall_gain_usd, 0)
  const loss = Math.abs(positions.filter(p => p.overall_gain_usd < 0).reduce((s, p) => s + p.overall_gain_usd, 0))
  const pf = (profit + 1) / (loss + 1)

  const invested = positions.reduce((s, p) => s + p.invested_usd, 0)
  const gain = profit - loss
  const wins = positions.filter(p => p.overall_gain_usd > 0).length
  const winRate = wins / heavyCount

  return { pf, heavyCount, invested, gain, winRate }
}

/**
 * V15 Smart Score 算法
 * Smart Score = 基础分 × 可信度因子 × Gini因子 × 剥头皮因子 × 胜率因子
 */
export function analyzeSportsTraderV15(
  userStats: UserStats,
  recentPositions: UserPosition[],      // 近期持仓（limit50）
  historyPositions: UserPosition[] = [] // 历史全量持仓（可选，用于计算历史PF）
): AnalysisResultV15 {
  const emptyResult: AnalysisResultV15 = {
    score: 0,
    recent_pf: 0, history_pf: 0,
    recent_pf_score: 0, history_pf_score: 0, base_score: 0,
    credibility_factor: 1, gini: 0, gini_factor: 1,
    scalping_factor: 1, win_rate_factor: 1, avg_win_roi: 0,
    sample_count: 0, heavy_trades_count: 0,
    market_invested: 0, market_gain: 0, market_win_rate: 0, true_win_rate: 0,
    median_invested: 0
  }

  // 过滤小于 $10 的单子
  const validRecent = recentPositions.filter(p => (p.invested_usd || 0) >= 10)
  if (validRecent.length < 3) {
    return { ...emptyResult, sample_count: validRecent.length }
  }

  // 截取最近 50 单
  const limit50 = validRecent.slice(0, 50)
  const sampleCount = limit50.length

  // ========== 1. 计算近期PF（limit50全量）==========
  const recentStats = calculatePfFromPositions(limit50)
  const recentPf = recentStats.pf
  const heavyCount = recentStats.heavyCount

  if (heavyCount === 0) {
    return { ...emptyResult, sample_count: sampleCount }
  }

  // ========== 2. 计算历史PF（全量）==========
  let historyPf = recentPf // 默认使用近期PF
  if (historyPositions.length > 0) {
    const validHistory = historyPositions.filter(p => (p.invested_usd || 0) >= 10)
    const historyStats = calculatePfFromPositions(validHistory)
    historyPf = historyStats.pf
  }

  // ========== 3. 计算基础分（0-100）==========
  const recentPfScore = calculatePfScore(recentPf, 60)
  const historyPfScore = calculatePfScore(historyPf, 40)
  const baseScore = recentPfScore + historyPfScore

  // ========== 4. 计算可信度因子（0.3-1.0）==========
  // 基于本市场数据，样本太少时惩罚
  const credibilityFactor = calculateCredibilityFactor(sampleCount, recentStats.invested)

  // ========== 5. 计算Gini因子（0.5-1.0）==========
  const profits = limit50.map(p => p.overall_gain_usd)
  const gini = calculateGini(profits)
  const giniFactor = calculateGiniFactor(gini)

  // ========== 6. 计算剥头皮因子（0.3-1.0）==========
  const { factor: scalpingFactor, avgWinRoi } = calculateScalpingFactor(limit50)

  // ========== 7. 计算胜率因子（0.8-1.1）==========
  const { rawWinRate, trueWinRate, winRateFactor, medianInvested } = calculateTrueWinRate(limit50)

  // ========== 8. 最终得分（cap 100）==========
  const finalScore = Math.min(100, baseScore * credibilityFactor * giniFactor * scalpingFactor * winRateFactor)

  return {
    score: Math.round(finalScore * 10) / 10,

    recent_pf: Math.round(recentPf * 100) / 100,
    history_pf: Math.round(historyPf * 100) / 100,
    recent_pf_score: Math.round(recentPfScore * 10) / 10,
    history_pf_score: Math.round(historyPfScore * 10) / 10,
    base_score: Math.round(baseScore * 10) / 10,

    credibility_factor: Math.round(credibilityFactor * 1000) / 1000,
    gini: Math.round(gini * 100) / 100,
    gini_factor: Math.round(giniFactor * 1000) / 1000,
    scalping_factor: scalpingFactor,
    win_rate_factor: winRateFactor,
    avg_win_roi: Math.round(avgWinRoi * 10000) / 100,  // 转为百分比，保留2位小数

    sample_count: sampleCount,
    heavy_trades_count: heavyCount,
    market_invested: Math.round(recentStats.invested * 100) / 100,
    market_gain: Math.round(recentStats.gain * 100) / 100,
    market_win_rate: Math.round(rawWinRate * 10000) / 100,  // 转为百分比，保留2位小数
    true_win_rate: Math.round(trueWinRate * 10000) / 100,  // 转为百分比，保留2位小数
    median_invested: medianInvested
  }
}

/**
 * 根据分数返回用户画像标签（6档）
 */
export function getTraderPersonaV14(score: number): {
  level: string
  label: string
  description: string
  action: string
} {
  if (score >= 70) {
    return {
      level: 'ELITE',
      label: '顶级玩家',
      description: '近期和历史PF都很高，盈利均匀分布，是真正的聪明钱。',
      action: '🔥 重点跟单'
    }
  } else if (score >= 60) {
    return {
      level: 'SHARP',
      label: '聪明钱',
      description: '有明显的盈利能力，属于稳健型职业玩家。',
      action: '✅ 值得关注'
    }
  } else if (score >= 40) {
    return {
      level: 'SKILLED',
      label: '有效玩家',
      description: '能小幅跑赢市场，有一定参考价值。',
      action: '👀 可参考'
    }
  } else if (score >= 25) {
    return {
      level: 'AVERAGE',
      label: '普通玩家',
      description: '表现一般，盈亏接近平衡。',
      action: '⚖️ 中性参考'
    }
  } else if (score >= 10) {
    return {
      level: 'WEAK',
      label: '弱势玩家',
      description: '表现欠佳，可作为反向参考。',
      action: '⚠️ 反向参考'
    }
  } else {
    return {
      level: 'INVALID',
      label: '无效数据',
      description: '样本不足或数据异常，不具参考价值。',
      action: '🚫 不参考'
    }
  }
}

// 导出主函数（V15版本）
export { analyzeSportsTraderV15 as analyzeSportsTrader }
export { getTraderPersonaV14 as getTraderPersona }
export type { AnalysisResultV15 as AnalysisResult }
