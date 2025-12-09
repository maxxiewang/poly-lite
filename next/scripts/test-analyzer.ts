/**
 * 测试 V14 Sports Edition 评分算法
 * 公式：Smart Score = 基础分 × 可信度因子 × Gini因子
 */

import { analyzeSportsTrader, getTraderPersona } from '../utils/sports-trader-analyzer'

// 测试用例 1: 顶级猎手（高 PF + 大资金）
const alphaTrader = {
  userStats: { total_positions: 100, total_invested: 100000 },
  positions: [
    { invested_usd: 5000, overall_gain_usd: 3000 },   // 赢
    { invested_usd: 4500, overall_gain_usd: 2500 },   // 赢
    { invested_usd: 5500, overall_gain_usd: -1000 },  // 输
    { invested_usd: 6000, overall_gain_usd: 3500 },   // 赢
    { invested_usd: 4800, overall_gain_usd: 2800 },   // 赢
    { invested_usd: 5200, overall_gain_usd: 3200 },   // 赢
    { invested_usd: 100, overall_gain_usd: 50 },      // 小单（会被过滤）
    { invested_usd: 5100, overall_gain_usd: -800 },   // 输
    { invested_usd: 5300, overall_gain_usd: 3100 },   // 赢
    { invested_usd: 4900, overall_gain_usd: 2900 },   // 赢
  ]
}

// 测试用例 2: 资深玩家（中等 PF）
const veteranTrader = {
  userStats: { total_positions: 50, total_invested: 20000 },
  positions: [
    { invested_usd: 1000, overall_gain_usd: 500 },
    { invested_usd: 1200, overall_gain_usd: -300 },
    { invested_usd: 1100, overall_gain_usd: 400 },
    { invested_usd: 1300, overall_gain_usd: 600 },
    { invested_usd: 1000, overall_gain_usd: -200 },
    { invested_usd: 1150, overall_gain_usd: 450 },
    { invested_usd: 1250, overall_gain_usd: 500 },
    { invested_usd: 1100, overall_gain_usd: -250 },
    { invested_usd: 1200, overall_gain_usd: 550 },
    { invested_usd: 1050, overall_gain_usd: 350 },
  ]
}

// 测试用例 3: 普通赌徒（PF ≈ 1）
const whaleTrader = {
  userStats: { total_positions: 200, total_invested: 80000 },
  positions: [
    { invested_usd: 8000, overall_gain_usd: 1000 },
    { invested_usd: 7500, overall_gain_usd: -1200 },
    { invested_usd: 8200, overall_gain_usd: 800 },
    { invested_usd: 7800, overall_gain_usd: -900 },
    { invested_usd: 8100, overall_gain_usd: 1100 },
    { invested_usd: 7900, overall_gain_usd: -1000 },
    { invested_usd: 8300, overall_gain_usd: 700 },
    { invested_usd: 7700, overall_gain_usd: -800 },
    { invested_usd: 8000, overall_gain_usd: 900 },
    { invested_usd: 7600, overall_gain_usd: -1100 },
  ]
}

// 测试用例 4: 韭菜（低 PF）
const noiseTrader = {
  userStats: { total_positions: 30, total_invested: 5000 },
  positions: [
    { invested_usd: 500, overall_gain_usd: -300 },
    { invested_usd: 600, overall_gain_usd: -400 },
    { invested_usd: 550, overall_gain_usd: 100 },
    { invested_usd: 580, overall_gain_usd: -350 },
    { invested_usd: 520, overall_gain_usd: -280 },
    { invested_usd: 590, overall_gain_usd: 150 },
    { invested_usd: 540, overall_gain_usd: -320 },
    { invested_usd: 570, overall_gain_usd: -290 },
    { invested_usd: 560, overall_gain_usd: -310 },
    { invested_usd: 530, overall_gain_usd: 120 },
  ]
}

// 测试用例 5: 运气选手（3 连胜但样本太少）
const luckyTrader = {
  userStats: { total_positions: 3, total_invested: 1000 },
  positions: [
    { invested_usd: 300, overall_gain_usd: 200 },
    { invested_usd: 350, overall_gain_usd: 250 },
    { invested_usd: 320, overall_gain_usd: 220 },
  ]
}

console.log('🧪 V14 Sports Edition 评分算法测试\n')
console.log('='.repeat(80))

const testCases = [
  { name: '顶级猎手 (Alpha)', ...alphaTrader },
  { name: '资深玩家 (Veteran)', ...veteranTrader },
  { name: '普通赌徒/巨鲸 (Whale)', ...whaleTrader },
  { name: '韭菜/噪音 (Noise)', ...noiseTrader },
  { name: '运气选手 (Lucky)', ...luckyTrader },
]

for (const testCase of testCases) {
  const result = analyzeSportsTrader(testCase.userStats, testCase.positions)
  const persona = getTraderPersona(result.score)

  console.log(`\n📊 ${testCase.name}`)
  console.log('-'.repeat(80))
  console.log(`   Smart Score:      ${result.score.toFixed(1)} / 100`)
  console.log(`   画像等级:         ${persona.level} - ${persona.label}`)
  console.log(`   操作建议:         ${persona.action}`)
  console.log(`   `)
  console.log(`   详细指标:`)
  console.log(`   ├─ 近期PF:        ${result.recent_pf.toFixed(2)}`)
  console.log(`   ├─ 历史PF:        ${result.history_pf.toFixed(2)}`)
  console.log(`   ├─ 近期PF得分:    ${result.recent_pf_score.toFixed(1)} / 60`)
  console.log(`   ├─ 历史PF得分:    ${result.history_pf_score.toFixed(1)} / 40`)
  console.log(`   ├─ 基础分:        ${result.base_score.toFixed(1)} / 100`)
  console.log(`   ├─ 可信度因子:    ${result.credibility_factor.toFixed(3)}`)
  console.log(`   ├─ Gini系数:      ${result.gini.toFixed(2)}`)
  console.log(`   ├─ Gini因子:      ${result.gini_factor.toFixed(3)}`)
  console.log(`   ├─ 重仓单数:      ${result.heavy_trades_count}`)
  console.log(`   └─ 市场胜率:      ${result.market_win_rate.toFixed(1)}%`)
}

console.log('\n' + '='.repeat(80))
console.log('✅ 测试完成\n')
