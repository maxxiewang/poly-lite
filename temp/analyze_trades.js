const fs = require('fs')
const path = require('path')
// 我的用户，0x5b6e9bce6d8a533017e7f16987c9854c5da955b9
const API_BASE = 'https://data-api.polymarket.com'
const USER_WALLET = '0x507e52ef684ca2dd91f90a9d26d149dd3288beae'
const EVENT_ID = '125605'
const PAGE_SIZE = 10000

async function fetchTrades(user, eventId) {
  const allTrades = []
  let offset = 0

  while (true) {
    const url = `${API_BASE}/trades?limit=${PAGE_SIZE}&offset=${offset}&takerOnly=false&eventId=${eventId}&user=${user}`
    const response = await fetch(url)
    const data = await response.json()

    if (!Array.isArray(data) || data.length === 0) {
      break
    }

    allTrades.push(...data)
    console.log(`已获取 ${data.length} 条交易记录 (offset: ${offset})`)

    if (data.length < PAGE_SIZE) {
      break
    }

    offset += PAGE_SIZE
  }

  console.log(`总共获取 ${allTrades.length} 条交易记录`)
  return allTrades
}

async function fetchTradesByTakerType(user, eventId, takerOnly) {
  const allTrades = []
  let offset = 0

  while (true) {
    const url = `${API_BASE}/trades?limit=${PAGE_SIZE}&offset=${offset}&takerOnly=${takerOnly}&eventId=${eventId}&user=${user}`
    const response = await fetch(url)
    const data = await response.json()

    if (!Array.isArray(data) || data.length === 0) {
      break
    }

    allTrades.push(...data)
    console.log(`已获取 ${data.length} 条交易记录 (takerOnly=${takerOnly}, offset: ${offset})`)

    if (data.length < PAGE_SIZE) {
      break
    }

    offset += PAGE_SIZE
  }

  console.log(`takerOnly=${takerOnly} 总共获取 ${allTrades.length} 条交易记录`)
  return allTrades
}

function saveApiResponse(data, filename) {
  const apiResponsesDir = path.join(__dirname, '..', 'api_responses')
  if (!fs.existsSync(apiResponsesDir)) {
    fs.mkdirSync(apiResponsesDir, { recursive: true })
  }
  const filepath = path.join(apiResponsesDir, filename)
  fs.writeFileSync(filepath, JSON.stringify(data, null, 2))
  console.log(`数据已保存到: ${filepath}`)
}

function analyzeConditionTrading(trades) {
  const tradesByTitle = {}

  trades.forEach((t) => {
    const title = t.title
    const outcome = t.outcome
    const outcomeIndex = t.outcomeIndex

    if (!tradesByTitle[title]) {
      tradesByTitle[title] = {}
    }

    const key = `${outcome} (${outcomeIndex})`

    if (!tradesByTitle[title][key]) {
      tradesByTitle[title][key] = {
        buy: { count: 0, volume: 0, shares: 0 },
        sell: { count: 0, volume: 0, shares: 0 },
      }
    }

    const item = tradesByTitle[title][key]
    const tradeVal = t.size * t.price

    if (t.side === 'BUY') {
      item.buy.count += 1
      item.buy.volume += tradeVal
      item.buy.shares += t.size
    } else {
      item.sell.count += 1
      item.sell.volume += tradeVal
      item.sell.shares += t.size
    }
  })

  return tradesByTitle
}

function mergeAnalysis(takerAnalysis, makerAnalysis) {
  const merged = {}

  for (const title in takerAnalysis) {
    if (!merged[title]) {
      merged[title] = {}
    }

    for (const key in takerAnalysis[title]) {
      if (!merged[title][key]) {
        merged[title][key] = {
          buy: { count: 0, volume: 0, shares: 0 },
          sell: { count: 0, volume: 0, shares: 0 },
        }
      }

      const takerItem = takerAnalysis[title][key]
      const mergedItem = merged[title][key]

      mergedItem.buy.count += takerItem.buy.count
      mergedItem.buy.volume += takerItem.buy.volume
      mergedItem.buy.shares += takerItem.buy.shares
      mergedItem.sell.count += takerItem.sell.count
      mergedItem.sell.volume += takerItem.sell.volume
      mergedItem.sell.shares += takerItem.sell.shares
    }
  }

  for (const title in makerAnalysis) {
    if (!merged[title]) {
      merged[title] = {}
    }

    for (const key in makerAnalysis[title]) {
      if (!merged[title][key]) {
        merged[title][key] = {
          buy: { count: 0, volume: 0, shares: 0 },
          sell: { count: 0, volume: 0, shares: 0 },
        }
      }

      const makerItem = makerAnalysis[title][key]
      const mergedItem = merged[title][key]

      mergedItem.buy.count += makerItem.buy.count
      mergedItem.buy.volume += makerItem.buy.volume
      mergedItem.buy.shares += makerItem.buy.shares
      mergedItem.sell.count += makerItem.sell.count
      mergedItem.sell.volume += makerItem.sell.volume
      mergedItem.sell.shares += makerItem.sell.shares
    }
  }

  return merged
}

function printAnalysis(user, eventId, analysis, title = '🔎 POLYMARKET 交易分析') {
  console.log('\n' + title)
  console.log(`用户: ${user}`)
  console.log(`事件: ${EVENT_ID}`)
  console.log(`子市场数: ${Object.keys(analysis).length}`)
  console.log('='.repeat(75))

  for (const title in analysis) {
    const outcomes = analysis[title]
    const outcomeKeys = Object.keys(outcomes).sort()

    console.log(`\n【${title}】`)
    console.log(`  ┌────────────────────┬────────────────────────────────────────────────────┐`)

    for (let i = 0; i < outcomeKeys.length; i++) {
      const key = outcomeKeys[i]
      const info = outcomes[key]
      const netVol = info.buy.volume - info.sell.volume
      const netShares = info.buy.shares - info.sell.shares

      console.log(
        `  │ ${key.padEnd(18)} │ BUY: ${info.buy.count.toString().padStart(2)}笔 $${info.buy.volume
          .toFixed(2)
          .padStart(10)} │ SELL: ${info.sell.count.toString().padStart(2)}笔 $${info.sell.volume
          .toFixed(2)
          .padStart(10)} │`
      )
      console.log(
        `  │ ${' '.repeat(18)}│ 净额: $${netVol.toFixed(2).padStart(10)} 当前持仓: ${netShares
          .toFixed(0)
          .padStart(10)}份额 │`
      )

      if (i < outcomeKeys.length - 1) {
        console.log(`  ├─────────────────────────────────────────────────────────────────────────┤`)
      } else {
        console.log(`  └─────────────────────────────────────────────────────────────────────────┘`)
      }
    }
  }
}

async function main() {
  try {
    console.log(`正在获取用户 ${USER_WALLET} 在事件 ${EVENT_ID} 的交易数据...`)

    console.log('\n获取 takerOnly=true 的交易数据...')
    const takerTrades = await fetchTradesByTakerType(USER_WALLET, EVENT_ID, true)

    console.log('\n获取 takerOnly=false 的交易数据...')
    const allTrades = await fetchTradesByTakerType(USER_WALLET, EVENT_ID, false)

    const makerTrades = allTrades.filter((t) => {
      return !takerTrades.some((tt) => tt.transactionHash === t.transactionHash)
    })

    console.log(
      `\n数据统计: takerOnly=${takerTrades.length} 条, takerOnly=false=${allTrades.length} 条, maker=${makerTrades.length} 条`
    )

    const filename = `trades_user_${USER_WALLET.slice(0, 8)}_event_${EVENT_ID}_${Date.now()}.json`
    saveApiResponse(allTrades, filename)

    const takerAnalysis = analyzeConditionTrading(takerTrades)
    const makerAnalysis = analyzeConditionTrading(makerTrades)
    const mergedAnalysis = mergeAnalysis(takerAnalysis, makerAnalysis)

    printAnalysis(USER_WALLET, EVENT_ID, takerAnalysis, '📊 TAKER 交易分析 (主动成交)')

    printAnalysis(USER_WALLET, EVENT_ID, makerAnalysis, '📊 MAKER 交易分析 (挂单成交)')

    printAnalysis(USER_WALLET, EVENT_ID, mergedAnalysis, '📊 合并交易分析 (TAKER + MAKER)')
  } catch (error) {
    console.error('分析失败:', error.message)
  }
}

main()
