/**
 * 套利账号检测工具
 * 
 * 核心逻辑：
 * 1. 活跃持仓数：>= 200 开始怀疑
 * 2. 持仓比例：总持仓数 / 参与事件数 >= 1.5 开始怀疑
 * 
 * 套利特征：
 * - 同一事件多次下注（双边下注、对冲）
 * - 大量活跃持仓（机器人批量操作）
 */

export interface ArbitrageDetectionResult {
  arbitrage_level: 'EXTREME' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NORMAL'
  arbitrage_score: number
  arbitrage_reason: string
  is_arbitrage: boolean
}

export interface TraderDashboardData {
  active_positions: number
  total_positions: number
  event_ct: number
  overall_gain?: number
}

/**
 * 检测套利账号
 * @param traderId 交易员钱包地址，新接口
 * @returns 套利检测结果
 */
export async function detectArbitrage(traderId: string): Promise<ArbitrageDetectionResult> {
  const POSITIONS_PAGE_SIZE = 500
  const MAX_POSITIONS_LIMIT = 10000
  const url = 'https://data-api.polymarket.com/positions'

  let activePositions = 0
  const arbitrageReasons: string[] = []

  try {
    const allPositions = []
    let offset = 0

    while (true) {
      const params = {
        user: traderId,
        limit: String(POSITIONS_PAGE_SIZE),
        offset: String(offset),
      }

      const queryString = new URLSearchParams(params).toString()
      const fullUrl = `${url}?${queryString}`
      const response = await fetch(fullUrl, { signal: AbortSignal.timeout(30000) })
      const data = await response.json()

      let positions = []
      if (Array.isArray(data)) {
        positions = data
      } else if (typeof data === 'object' && data !== null) {
        positions = data.positions || []
      }

      if (!positions || positions.length === 0) {
        break
      }

      allPositions.push(...positions)

      if (positions.length < POSITIONS_PAGE_SIZE) {
        break
      }

      offset += POSITIONS_PAGE_SIZE

      if (allPositions.length >= MAX_POSITIONS_LIMIT) {
        break
      }
    }

    const validPositions = allPositions.filter((position: any) => position.currentValue !== 0)
    activePositions = validPositions.length

    arbitrageReasons.push(`活跃持仓${activePositions}`)

  } catch (error: any) {
    console.error(`[ArbitrageDetector] 获取持仓失败: ${error?.message}`)
    arbitrageReasons.push('API请求失败')
  }

  let arbitrageScore = 0
  let arbitrageLevel: 'EXTREME' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NORMAL'

  if (activePositions > 80) {
    arbitrageLevel = 'HIGH'
    arbitrageScore = 60
  } else if (activePositions > 40) {
    arbitrageLevel = 'LOW'
    arbitrageScore = 20
  } else {
    arbitrageLevel = 'NORMAL'
    arbitrageScore = 0
  }

  const arbitrageReason = arbitrageReasons.join('; ')
  const isArbitrage = arbitrageLevel !== 'NORMAL'

  return {
    arbitrage_level: arbitrageLevel,
    arbitrage_score: arbitrageScore,
    arbitrage_reason: arbitrageReason,
    is_arbitrage: isArbitrage
  }
}

/**
 * 检测套利账号
 * 注意，这是老接口，polymarket analytics的API
 * @param dashboard 交易员仪表盘数据
 * @returns 套利检测结果
 */
export function detectOldArbitrage(dashboard: TraderDashboardData): ArbitrageDetectionResult {
  const activePositions = dashboard.active_positions || 0
  const totalPositions = dashboard.total_positions || 0
  const eventCt = dashboard.event_ct || 1

  let arbitrageScore = 0
  const arbitrageReasons: string[] = []

  // 金标准1: 活跃持仓数
  // 套利机器人通常有大量活跃持仓
  if (activePositions >= 500) {
    arbitrageScore += 60
    arbitrageReasons.push(`活跃持仓${activePositions}>=500`)
  } else if (activePositions >= 300) {
    arbitrageScore += 50
    arbitrageReasons.push(`活跃持仓${activePositions}>=300`)
  } else if (activePositions >= 200) {
    arbitrageScore += 35
    arbitrageReasons.push(`活跃持仓${activePositions}>=200`)
  } else if (activePositions >= 150) {
    arbitrageScore += 20
    arbitrageReasons.push(`活跃持仓${activePositions}>=150`)
  } else if (activePositions >= 75) {
    arbitrageScore += 10
    arbitrageReasons.push(`活跃持仓${activePositions}>=75`)
  }

  // 金标准2: 持仓比例（权重最高）
  // 同一事件多次下注是典型套利特征（双边下注、对冲）
  const positionRatio = totalPositions / eventCt

  if (positionRatio >= 4.0) {
    arbitrageScore += 60
    arbitrageReasons.push(`持仓比例${positionRatio.toFixed(2)}>=4.0`)
  } else if (positionRatio >= 3.0) {
    arbitrageScore += 50
    arbitrageReasons.push(`持仓比例${positionRatio.toFixed(2)}>=3.0`)
  } else if (positionRatio >= 2.5) {
    arbitrageScore += 40
    arbitrageReasons.push(`持仓比例${positionRatio.toFixed(2)}>=2.5`)
  } else if (positionRatio >= 2.0) {
    arbitrageScore += 20
    arbitrageReasons.push(`持仓比例${positionRatio.toFixed(2)}>=2.0`)
  } else if (positionRatio >= 1.5) {
    arbitrageScore += 5
    arbitrageReasons.push(`持仓比例${positionRatio.toFixed(2)}>=1.5`)
  }

  // 根据评分确定套利程度（5级分类）
  let arbitrageLevel: 'EXTREME' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NORMAL'

  if (arbitrageScore >= 80) {
    arbitrageLevel = 'EXTREME' // 极高
  } else if (arbitrageScore >= 60) {
    arbitrageLevel = 'HIGH' // 高
  } else if (arbitrageScore >= 40) {
    arbitrageLevel = 'MEDIUM' // 中等
  } else if (arbitrageScore >= 15) {
    arbitrageLevel = 'LOW' // 低
  } else {
    arbitrageLevel = 'NORMAL' // 普通用户
  }

  const arbitrageReason = arbitrageReasons.join('; ')
  const isArbitrage = arbitrageLevel !== 'NORMAL'

  return {
    arbitrage_level: arbitrageLevel,
    arbitrage_score: arbitrageScore,
    arbitrage_reason: arbitrageReason,
    is_arbitrage: isArbitrage
  }
}

/**
 * 获取套利等级的中文标签
 */
export function getArbitrageLevelLabel(level: string): string {
  const labels: Record<string, string> = {
    'EXTREME': '🔥 极高套利',
    'HIGH': '🎯 高套利',
    'MEDIUM': '⚠️ 中等套利',
    'LOW': '💡 低套利',
    'NORMAL': '✅ 普通用户'
  }
  return labels[level] || '未知'
}

/**
 * 判断是否应该过滤该用户（不参与 Smart Score 评分）
 * 
 * 规则：EXTREME 和 HIGH 级别的套利账号不参与评分
 */
export function shouldFilterArbitrage(level: string): boolean {
  return level === 'EXTREME' || level === 'HIGH'
}
