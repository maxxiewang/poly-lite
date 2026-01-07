import fs from 'fs'
import path from 'path'

// 使用polymarket官方API获取TOP30持仓数据的脚本
async function main() {
  const eventId = '120513'
  const markets = await fetchMarkets(eventId)
  if (!Array.isArray(markets) || markets.length === 0) {
    console.log(`事件 ${eventId} 无子市场或未获取到数据`)
    process.exit(0)
  }
  const top5Markets = markets.sort((a, b) => (parseFloat(b.volume) || 0) - (parseFloat(a.volume) || 0)).slice(0, 5)
  console.log(`事件 ${eventId} 共 ${markets.length} 个子市场，已按 Volume 排序，选取前 5 个\n`)
  const allHolders = []
  for (const m of top5Markets) {
    const title = m.title || m.question || ''
    const conditionId = m.conditionId || m.condition_id || m.ctfId || m.negRiskMarketID || ''
    if (!conditionId) continue
    let outcomes = []
    if (Array.isArray(m.outcomes)) outcomes = m.outcomes
    else if (typeof m.outcomes === 'string') {
      try {
        outcomes = JSON.parse(m.outcomes)
      } catch {}
    }
    let outcomePrices = []
    if (Array.isArray(m.outcomePrices)) outcomePrices = m.outcomePrices
    else if (typeof m.outcomePrices === 'string') {
      try {
        outcomePrices = JSON.parse(m.outcomePrices).map((p) => parseFloat(p))
      } catch {}
    }
    const holdersGroups = await fetchHolders(conditionId, 20)
    for (const g of holdersGroups) {
      const hs = Array.isArray(g.holders) ? g.holders : []
      for (const h of hs) {
        const oi = typeof h.outcomeIndex === 'number' ? h.outcomeIndex : 0
        const price = outcomePrices[oi] || 0
        const currentValue = (h.amount || 0) * price
        const outcomeLabel = Array.isArray(outcomes) && outcomes[oi] ? outcomes[oi] : `outcome${oi}`
        let question = outcomeLabel
        if (m.groupItemTitle) {
          let groupTitle = m.groupItemTitle
          if (groupTitle.startsWith('Draw')) {
            groupTitle = 'Draw'
          }
          question = `${groupTitle} - ${outcomeLabel}`
        }
        const name = h.name || h.proxyWallet || ''
        allHolders.push({
          proxyWallet: h.proxyWallet,
          name,
          amount: h.amount || 0,
          outcomeIndex: oi,
          outcomeLabel,
          price,
          currentValue,
          marketTitle: title,
          conditionId,
          question,
        })
      }
    }
  }
  const top30 = allHolders.sort((a, b) => b.currentValue - a.currentValue).slice(0, 30)
  console.log(`\nTop30 持仓（按当前价值降序）：\n`)
  console.log('排名 | 持有人 | 持仓数量 | 选项价格 | 当前价值 | 市场')
  console.log('--- | --- | --- | --- | --- | ---')
  for (let i = 0; i < top30.length; i++) {
    const h = top30[i]
    console.log(
      `${i + 1} | ${h.name} | ${h.amount.toFixed(2)} | ${h.price.toFixed(3)} | ${h.currentValue.toFixed(2)} | ${
        h.question
      }`
    )
  }
  saveTop30ToJson(eventId, top30)
}

async function fetchMarkets(eventId) {
  const url = `https://gamma-api.polymarket.com/events/${eventId}`
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) return []
    const data = await res.json()
    saveApiResponse(`event_${eventId}.json`, data)
    return data.markets || []
  } catch {
    return []
  }
}

async function fetchHolders(conditionId, limit) {
  const url = `https://data-api.polymarket.com/holders?limit=${limit}&market=${conditionId}`
  try {
    const res = await fetch(url, { method: 'GET', headers: { Accept: 'application/json' } })
    if (!res.ok) return []
    const data = await res.json()
    saveApiResponse(`holders_${conditionId.slice(0, 10)}.json`, data)
    return Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

function saveApiResponse(filename, data) {
  const apiDir = path.join(process.cwd(), 'api_responses')
  if (!fs.existsSync(apiDir)) {
    fs.mkdirSync(apiDir, { recursive: true })
  }
  const filepath = path.join(apiDir, filename)
  fs.writeFileSync(filepath, JSON.stringify(data, null, 2), 'utf-8')
}

function saveTop30ToJson(eventId, top30) {
  const outputData = {
    eventId,
    timestamp: new Date().toISOString(),
    totalHolders: top30.length,
    top30: top30.map((h, i) => ({
      rank: i + 1,
      proxyWallet: h.proxyWallet,
      name: h.name,
      amount: h.amount,
      outcomeIndex: h.outcomeIndex,
      outcomeLabel: h.outcomeLabel,
      price: h.price,
      currentValue: h.currentValue,
      marketTitle: h.marketTitle,
      conditionId: h.conditionId,
      question: h.question,
    })),
  }
  const apiDir = path.join(process.cwd(), 'api_responses')
  if (!fs.existsSync(apiDir)) {
    fs.mkdirSync(apiDir, { recursive: true })
  }
  const filepath = path.join(apiDir, `top30_${eventId}.json`)
  fs.writeFileSync(filepath, JSON.stringify(outputData, null, 2), 'utf-8')
  console.log(`\nTop30 数据已保存到: ${filepath}`)
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
