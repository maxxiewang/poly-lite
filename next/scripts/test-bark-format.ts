import { pushToBark, type ModelResult, type Top3Holder } from '@/agent/notify/bark'

const mockRecommendation = {
  event_id: '95836',
  event_title: 'Capitals vs. Panthers',
  start_time: '2025-12-30T00:00:00Z',
  direction: 'Panthers',
  market_type: 'Moneyline',
  confidence: 72,
  analysis_summary: '职业共识91.7%(11人/12人支持Panthers) + TOP3信号分散(2 Capitals vs 1 Panthers) + 信号不一致但职业共识极强',
  risk_warning: 'TOP3持仓与职业共识方向相反，头部资金支持Capitals但职业群体压倒性支持Panthers，存在信息不对称风险'
}

const mockModelResults: ModelResult[] = [
  {
    model_name: 'claude-sonnet',
    recommend: true,
    direction: 'Panthers',
    confidence: 72,
    market_type: 'Moneyline',
    analysis_summary: '职业共识91.7%(11人/12人支持Panthers) + TOP3信号分散(2 Capitals vs 1 Panthers) + 信号不一致但职业共识极强',
    risk_warning: 'TOP3持仓与职业共识方向相反，头部资金支持Capitals但职业群体压倒性支持Panthers，存在信息不对称风险',
    created_at: new Date().toISOString(),
    duration_ms: 1234
  },
  {
    model_name: 'glm-4.7',
    recommend: false,
    direction: 'Capitals',
    confidence: 10,
    market_type: 'Moneyline',
    analysis_summary: '头部大户TOP1和TOP3支持Capitals形成中等信号，但Smart验证环节显示绝大多数Smart玩家(11/12)及高分玩家支持Panthers，与大户方向严重相背。',
    risk_warning: 'Smart玩家与普通玩家高度共识看好Panthers，大户方向缺乏Smart验证且被雷达反向，无优势可言。',
    created_at: new Date().toISOString(),
    duration_ms: 1567
  },
  {
    model_name: 'mimo',
    recommend: true,
    direction: 'Panthers',
    confidence: 55,
    market_type: 'Moneyline',
    analysis_summary: '职业共识91.67%(11/12人支持Panthers)，TOP3中等信号(2人Capitals,1人Panthers)与职业共识不一致',
    risk_warning: 'TOP3持仓与职业共识方向不一致，需谨慎',
    created_at: new Date().toISOString(),
    duration_ms: 987
  }
]

const mockTop3Holders: Top3Holder[] = [
  {
    trader_name: 'stakesroyale',
    direction: 'Capitals',
    invested_usd: 2511,
    smart_score: 60.6
  },
  {
    trader_name: 'betmaster99',
    direction: 'Capitals',
    invested_usd: 1890,
    smart_score: 58.3
  },
  {
    trader_name: 'whaletrader',
    direction: 'Panthers',
    invested_usd: 1456,
    smart_score: 55.2
  }
]

async function testBarkPush() {
  console.log('=== Bark 推送格式预览 (使用真实数据 event-95836) ===\n')
  console.log('标题:')
  const strengthLabel = mockRecommendation.confidence >= 70 ? 'Strong' : mockRecommendation.confidence >= 55 ? 'Solid' : 'Weak'
  const emoji = mockRecommendation.confidence >= 70 ? '🟢' : mockRecommendation.confidence >= 55 ? '🔵' : '⚪'
  const title = `${emoji} ${mockRecommendation.direction} | ${strengthLabel} ${mockRecommendation.confidence}`
  console.log(title)
  console.log('\n内容:')

  const bodyParts: string[] = []

  if (mockModelResults && mockModelResults.length > 0) {
    mockModelResults.forEach(model => {
      const recommendLabel = model.recommend ? 'BET' : 'SKIP'
      const modelEmoji = model.recommend ? '✅' : '❌'
      bodyParts.push(`${modelEmoji} ${model.model_name}: ${recommendLabel} | ${model.direction || '-'} | ${model.market_type || '-'} | ${model.confidence}%`)
    })
    bodyParts.push('')
  }

  if (mockTop3Holders && mockTop3Holders.length > 0) {
    bodyParts.push('TOP3:')
    mockTop3Holders.forEach(holder => {
      const name = holder.trader_name.length > 12 ? holder.trader_name.slice(0, 12) : holder.trader_name
      const score = holder.smart_score !== null ? holder.smart_score.toFixed(1) : 'N/A'
      bodyParts.push(`${name} → ${holder.direction} | $${holder.invested_usd.toLocaleString()} | Score: ${score}`)
    })
    bodyParts.push('')
  }

  const summaryLine = mockRecommendation.analysis_summary.length > 120 ? mockRecommendation.analysis_summary.slice(0, 119) + '…' : mockRecommendation.analysis_summary
  if (summaryLine) bodyParts.push(summaryLine)

  const riskLine = mockRecommendation.risk_warning.length > 80 ? mockRecommendation.risk_warning.slice(0, 79) + '…' : mockRecommendation.risk_warning
  if (riskLine) bodyParts.push(`风险:${riskLine}`)

  const body = bodyParts.join('\n')
  console.log(body)

  console.log('\n=== 实际推送测试 ===')
  const result = await pushToBark(mockRecommendation, mockModelResults, mockTop3Holders)
  console.log(`推送结果: ${result ? '成功' : '失败'}`)
}

testBarkPush()
