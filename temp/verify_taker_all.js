const fs = require('fs')
const path = require('path')

const API_BASE = 'https://data-api.polymarket.com'
const USER_WALLET = '0x507e52ef684ca2dd91f90a9d26d149dd3288beae'
const EVENT_ID = '138791'
const PAGE_SIZE = 10000

async function fetchTrades(user, eventId, takerOnly) {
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
    console.log(`takerOnly=${takerOnly}: 已获取 ${data.length} 条交易记录 (offset: ${offset})`)

    if (data.length < PAGE_SIZE) {
      break
    }

    offset += PAGE_SIZE
  }

  console.log(`takerOnly=${takerOnly}: 总共获取 ${allTrades.length} 条交易记录`)
  return allTrades
}

function saveTrades(trades, filename) {
  const apiResponsesDir = path.join(__dirname, '..', 'api_responses')
  if (!fs.existsSync(apiResponsesDir)) {
    fs.mkdirSync(apiResponsesDir, { recursive: true })
  }
  const filepath = path.join(apiResponsesDir, filename)
  fs.writeFileSync(filepath, JSON.stringify(trades, null, 2))
  console.log(`数据已保存到: ${filepath}`)
}

function verifyTakerInAllTrades(takerTrades, allTrades) {
  console.log('\n' + '='.repeat(80))
  console.log('开始验证 takerOnly=true 的交易是否都在 takerOnly=false 中')
  console.log('='.repeat(80))

  const allTxHashes = new Set(allTrades.map(t => t.transactionHash))
  const missingTrades = []
  const matchedTrades = []

  takerTrades.forEach(takerTrade => {
    const txHash = takerTrade.transactionHash
    if (allTxHashes.has(txHash)) {
      matchedTrades.push(takerTrade)
    } else {
      missingTrades.push(takerTrade)
    }
  })

  console.log(`\n验证结果:`)
  console.log(`  takerOnly=true 的交易总数: ${takerTrades.length}`)
  console.log(`  takerOnly=false 的交易总数: ${allTrades.length}`)
  console.log(`  匹配的交易数: ${matchedTrades.length}`)
  console.log(`  缺失的交易数: ${missingTrades.length}`)

  if (missingTrades.length > 0) {
    console.log(`\n⚠️  发现 ${missingTrades.length} 条 takerOnly=true 的交易不在 takerOnly=false 中:`)
    missingTrades.forEach((trade, index) => {
      console.log(`\n  [${index + 1}] 缺失交易:`)
      console.log(`      Transaction Hash: ${trade.transactionHash}`)
      console.log(`      Title: ${trade.title}`)
      console.log(`      Outcome: ${trade.outcome} (${trade.outcomeIndex})`)
      console.log(`      Side: ${trade.side}`)
      console.log(`      Size: ${trade.size}`)
      console.log(`      Price: ${trade.price}`)
      console.log(`      Timestamp: ${trade.timestamp}`)
    })
  } else {
    console.log(`\n✅ 验证通过! takerOnly=true 的所有交易都包含在 takerOnly=false 中`)
  }

  console.log('\n' + '='.repeat(80))

  return {
    totalTaker: takerTrades.length,
    totalAll: allTrades.length,
    matched: matchedTrades.length,
    missing: missingTrades.length,
    missingTrades: missingTrades
  }
}

function analyzeTradeOverlap(takerTrades, allTrades) {
  console.log('\n' + '='.repeat(80))
  console.log('交易重叠分析')
  console.log('='.repeat(80))

  const takerTxHashes = new Set(takerTrades.map(t => t.transactionHash))
  const allTxHashes = new Set(allTrades.map(t => t.transactionHash))

  const makerTrades = allTrades.filter(t => !takerTxHashes.has(t.transactionHash))

  console.log(`\n分类统计:`)
  console.log(`  Taker 交易数: ${takerTrades.length}`)
  console.log(`  Maker 交易数: ${makerTrades.length}`)
  console.log(`  总交易数 (takerOnly=false): ${allTrades.length}`)
  console.log(`  验证: ${takerTrades.length} + ${makerTrades.length} = ${takerTrades.length + makerTrades.length}`)

  if (takerTrades.length + makerTrades.length === allTrades.length) {
    console.log(`  ✅ 数据一致!`)
  } else {
    console.log(`  ⚠️  数据不一致!`)
  }

  console.log('\n' + '='.repeat(80))

  return {
    takerCount: takerTrades.length,
    makerCount: makerTrades.length,
    totalCount: allTrades.length,
    isConsistent: takerTrades.length + makerTrades.length === allTrades.length
  }
}

async function main() {
  try {
    console.log(`正在验证用户 ${USER_WALLET} 在事件 ${EVENT_ID} 的交易数据...`)
    console.log(`API Base: ${API_BASE}`)
    console.log(`Page Size: ${PAGE_SIZE}\n`)

    console.log('获取 takerOnly=true 的交易数据...')
    const takerTrades = await fetchTrades(USER_WALLET, EVENT_ID, true)

    console.log('\n获取 takerOnly=false 的交易数据...')
    const allTrades = await fetchTrades(USER_WALLET, EVENT_ID, false)

    console.log('\n保存数据到文件...')
    const timestamp = Date.now()
    saveTrades(takerTrades, `verify_taker_trades_${timestamp}.json`)
    saveTrades(allTrades, `verify_all_trades_${timestamp}.json`)

    const verificationResult = verifyTakerInAllTrades(takerTrades, allTrades)
    const overlapResult = analyzeTradeOverlap(takerTrades, allTrades)

    console.log('\n' + '='.repeat(80))
    console.log('最终结论')
    console.log('='.repeat(80))

    if (verificationResult.missing === 0 && overlapResult.isConsistent) {
      console.log(`✅ 确认: takerOnly=false 确实包含 takerOnly=true 的所有交易记录`)
      console.log(`   - takerOnly=true: ${verificationResult.totalTaker} 条`)
      console.log(`   - takerOnly=false: ${verificationResult.totalAll} 条`)
      console.log(`   - maker 交易: ${overlapResult.makerCount} 条`)
      console.log(`   - 验证通过，数据完全一致`)
    } else {
      console.log(`⚠️  验证失败!`)
      if (verificationResult.missing > 0) {
        console.log(`   - 有 ${verificationResult.missing} 条 taker 交易不在全量数据中`)
      }
      if (!overlapResult.isConsistent) {
        console.log(`   - 数据分类统计不一致`)
      }
    }

    console.log('='.repeat(80))

  } catch (error) {
    console.error('验证失败:', error.message)
    console.error(error.stack)
  }
}

main()
